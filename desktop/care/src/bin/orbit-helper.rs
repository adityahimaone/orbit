//! The part that runs as root. It serves one socket for one user and takes a few fixed requests.
//! `orbit-helper probe` only reads and needs no root.
#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("orbit-helper works on a Mac only");
    std::process::exit(2);
}

#[cfg(target_os = "macos")]
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        ["probe"] => mac::probe(),
        ["serve", "--uid", uid] => match uid.parse() {
            Ok(uid) => mac::serve(uid),
            Err(_) => std::process::exit(2),
        },
        _ => {
            eprintln!("usage: orbit-helper probe | serve --uid <number>");
            std::process::exit(2);
        }
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use orbit_care::{
        fans::Governor,
        helper::{LID_MARK, MAX_LINE, Reply, Request, SOCKET, VERSION},
        lid,
        mac::smc::Smc,
        smc::{self, Part},
    };
    use std::{
        io::{BufRead, BufReader, Read, Write},
        os::{
            fd::AsRawFd,
            unix::{fs::PermissionsExt, net::UnixListener, net::UnixStream},
        },
        process::Command,
        sync::{
            Arc, Mutex,
            atomic::{AtomicBool, Ordering},
        },
        time::{Duration, Instant},
    };

    /// What the fans and sensors are on this Mac, to see what will work before anything is changed.
    pub fn probe() {
        let Some(s) = Smc::open() else {
            println!("The SMC cannot be opened.");
            return;
        };
        let sensors = s.sensors();
        println!("Fans: {:?}", smc::fans(&s));
        println!("Processor: {:?} °C, graphics: {:?} °C", s.hottest(&sensors, Part::Cpu), s.hottest(&sensors, Part::Gpu));
        println!("Sensors: {}", sensors.iter().map(|x| x.0.as_str()).collect::<Vec<_>>().join(" "));
    }

    struct State {
        smc: Smc,
        sensors: Vec<(String, Part)>,
        fans: Mutex<Governor>,
        start: Instant,
        /// The lease, and whether sleep is switched off now.
        lid: Mutex<(lid::Lease, bool)>,
    }

    /// `pmset disablesleep` is the one way to keep a Mac on with its lid closed and no screen.
    fn sleepless(on: bool) -> bool {
        // The mark first: whatever happens next, the way back is known.
        if on && std::fs::write(LID_MARK, b"").is_err() {
            return false;
        }
        let done = Command::new("/usr/bin/pmset").args(["-a", "disablesleep", if on { "1" } else { "0" }]).env_clear().status().is_ok_and(|s| s.success());
        if done && !on {
            let _ = std::fs::remove_file(LID_MARK);
        }
        done
    }

    impl State {
        fn now(&self) -> u64 {
            self.start.elapsed().as_secs()
        }
        fn temp(&self) -> Option<f32> {
            self.smc.hottest(&self.sensors, Part::Cpu)
        }
        fn hold_lid(&self, temp: Option<f32>) {
            let mut l = self.lid.lock().unwrap_or_else(|e| e.into_inner());
            let want = l.0.holds(self.now(), temp);
            if want != l.1 && sleepless(want) {
                l.1 = want;
            }
        }
        fn tick(&self) {
            let temp = self.temp();
            self.hold_lid(temp);
            let mut g = self.fans.lock().unwrap_or_else(|e| e.into_inner());
            g.tick(&self.smc, self.now(), temp, &|| std::thread::sleep(Duration::from_millis(100)));
        }
        fn give_back(&self) {
            self.fans.lock().unwrap_or_else(|e| e.into_inner()).give_back(&self.smc);
        }

        fn status(&self) -> Reply {
            let g = self.fans.lock().unwrap_or_else(|e| e.into_inner());
            Reply { ok: true, version: VERSION, fans: smc::fans(&self.smc), want: g.want.clone(), gave: g.gave, left: g.left(self.now()), temp: self.temp(), lid: self.lid.lock().unwrap_or_else(|e| e.into_inner()).1, ..Default::default() }
        }

        fn answer(&self, r: Request) -> Reply {
            let run = |program: &str, args: &[&str]| Command::new(program).args(args).env_clear().status().is_ok_and(|s| s.success());
            let done = match r {
                Request::Status => true,
                Request::Lid { seconds } => {
                    self.lid.lock().unwrap_or_else(|e| e.into_inner()).0.hear(self.now(), seconds);
                    self.hold_lid(self.temp());
                    true
                }
                Request::Fan { want, seconds } => {
                    let heard = self.fans.lock().unwrap_or_else(|e| e.into_inner()).hear(self.now(), want, seconds);
                    if heard {
                        self.tick();
                    }
                    heard
                }
                Request::Purge => run("/usr/sbin/purge", &[]),
                Request::FlushDns => run("/usr/bin/dscacheutil", &["-flushcache"]) && run("/usr/bin/killall", &["-HUP", "mDNSResponder"]),
                Request::Reindex => run("/usr/bin/mdutil", &["-E", "/"]),
            };
            if done { self.status() } else { Reply::fail("refused") }
        }
    }

    fn talk(state: &State, mut c: UnixStream, uid: u32) {
        let (mut user, mut group) = (0, 0);
        // The socket is the owner's alone already; this says it a second time.
        if unsafe { libc::getpeereid(c.as_raw_fd(), &mut user, &mut group) } != 0 || (user != uid && user != 0) {
            return;
        }
        let _ = c.set_read_timeout(Some(Duration::from_secs(5)));
        let _ = c.set_write_timeout(Some(Duration::from_secs(5)));
        let mut line = String::new();
        let reply = match BufReader::new((&c).take(MAX_LINE)).read_line(&mut line) {
            Ok(n) if n > 0 => serde_json::from_str(&line).map_or_else(|_| Reply::fail("bad_request"), |r| state.answer(r)),
            _ => return,
        };
        let mut out = serde_json::to_vec(&reply).unwrap_or_default();
        out.push(b'\n');
        let _ = c.write_all(&out);
    }

    static STOP: AtomicBool = AtomicBool::new(false);
    extern "C" fn stop(_: i32) {
        STOP.store(true, Ordering::Relaxed);
    }

    pub fn serve(uid: u32) {
        let Some(smc) = Smc::open() else { std::process::exit(1) };
        let sensors = smc.sensors();
        let state = Arc::new(State { smc, sensors, fans: Mutex::default(), start: Instant::now(), lid: Mutex::default() });
        // Whatever an earlier run left behind, macOS has the fans now.
        state.give_back();
        // And sleep is as macOS had it, if this program was the one that switched it off.
        if std::path::Path::new(LID_MARK).exists() {
            sleepless(false);
        }
        unsafe {
            for signal in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
                libc::signal(signal, stop as extern "C" fn(i32) as libc::sighandler_t);
            }
            libc::signal(libc::SIGPIPE, libc::SIG_IGN);
        }
        let _ = std::fs::remove_file(SOCKET);
        let listen = UnixListener::bind(SOCKET).and_then(|l| {
            std::os::unix::fs::chown(SOCKET, Some(uid), None)?;
            std::fs::set_permissions(SOCKET, std::fs::Permissions::from_mode(0o600))?;
            Ok(l)
        });
        let Ok(listen) = listen else { std::process::exit(1) };
        let watch = state.clone();
        std::thread::spawn(move || {
            while !STOP.load(Ordering::Relaxed) {
                // A panic here must not leave a fan forced.
                if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| watch.tick())).is_err() {
                    watch.give_back();
                }
                std::thread::sleep(Duration::from_secs(1));
            }
            watch.give_back();
            if std::path::Path::new(LID_MARK).exists() {
                sleepless(false);
            }
            let _ = std::fs::remove_file(SOCKET);
            std::process::exit(0);
        });
        for c in listen.incoming().flatten() {
            talk(&state, c, uid);
        }
    }
}
