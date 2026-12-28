//! Orbit on the Touch Bar. A button that stays in the Control Strip while other apps are in
//! front needs two interfaces that Apple does not document. All of that is in `private` below:
//! each call first checks that it still exists, and without it the bar shows only while Orbit
//! itself is in front, which is the documented way.
use crate::{
    commands,
    core::{Core, clock},
    modules::{self, Bar, Key, Look, Press, today},
    show, windows,
};
use objc2::{AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, Message, define_class, msg_send, rc::Retained, runtime::AnyObject, sel};
use objc2_app_kit::{
    NSApplication, NSButton, NSCellImagePosition, NSColor, NSCustomTouchBarItem, NSFont, NSGestureRecognizer, NSGestureRecognizerState, NSImage, NSLineBreakMode, NSPressGestureRecognizer,
    NSStackView, NSTextField, NSTouchBar, NSTouchBarItem, NSTouchBarItemIdentifierFlexibleSpace, NSTouchTypeMask, NSUserInterfaceLayoutOrientation, NSView,
};
use objc2_foundation::{NSArray, NSData, NSObject, NSSet, NSSize, NSString, ns_string};
use std::{cell::RefCell, process::Command, sync::Arc};
use tauri::{AppHandle, Manager};

const STRIP: &str = "space.adityahimaone.orbit-desktop.strip";
const HOLD_SECONDS: f64 = 1.0;

/// The MacBook Pro models that were sold with one.
pub fn has_one() -> bool {
    let out = Command::new("/usr/sbin/sysctl").args(["-n", "hw.model"]).output();
    out.is_ok_and(|o| known(String::from_utf8_lossy(&o.stdout).trim()))
}

fn known(model: &str) -> bool {
    matches!(model, "MacBookPro13,2" | "MacBookPro13,3" | "MacBookPro14,2" | "MacBookPro14,3" | "MacBookPro17,1" | "Mac14,7")
        || model.starts_with("MacBookPro15,")
        || model.starts_with("MacBookPro16,")
}

/// Whether macOS still lets a button stay in the Control Strip.
pub fn strip() -> bool {
    private::there()
}

/// Everything that Apple does not document.
mod private {
    use objc2::{class, msg_send, runtime::Bool, sel};
    use objc2_app_kit::{NSTouchBar, NSTouchBarItem};
    use objc2_foundation::NSString;
    use std::{
        ffi::{CStr, c_char, c_void},
        sync::OnceLock,
    };

    unsafe extern "C" {
        fn dlopen(path: *const c_char, mode: i32) -> *mut c_void;
        fn dlsym(handle: *mut c_void, name: *const c_char) -> *mut c_void;
    }
    const FRAMEWORK: &CStr = c"/System/Library/PrivateFrameworks/DFRFoundation.framework/DFRFoundation";

    type Presence = unsafe extern "C" fn(*const NSString, Bool);

    fn presence() -> Option<Presence> {
        static FOUND: OnceLock<Option<usize>> = OnceLock::new();
        let at = (*FOUND.get_or_init(|| unsafe {
            let lib = dlopen(FRAMEWORK.as_ptr(), 1);
            let f = if lib.is_null() { lib } else { dlsym(lib, c"DFRElementSetControlStripPresenceForIdentifier".as_ptr()) };
            (!f.is_null()).then_some(f as usize)
        }))?;
        Some(unsafe { std::mem::transmute::<usize, Presence>(at) })
    }

    pub fn there() -> bool {
        presence().is_some()
            && class!(NSTouchBarItem).metaclass().responds_to(sel!(addSystemTrayItem:))
            && class!(NSTouchBarItem).metaclass().responds_to(sel!(removeSystemTrayItem:))
            && class!(NSTouchBar).metaclass().responds_to(sel!(presentSystemModalTouchBar:systemTrayItemIdentifier:))
            && class!(NSTouchBar).metaclass().responds_to(sel!(dismissSystemModalTouchBar:))
    }

    /// Puts the button there or takes it away.
    pub fn set(item: &NSTouchBarItem, id: &NSString, on: bool) {
        let Some(presence) = presence().filter(|_| there()) else { return };
        unsafe {
            if on {
                let _: () = msg_send![class!(NSTouchBarItem), addSystemTrayItem: item];
            }
            presence(id, Bool::new(on));
            if !on {
                let _: () = msg_send![class!(NSTouchBarItem), removeSystemTrayItem: item];
            }
        }
    }

    pub fn open(bar: &NSTouchBar, id: &NSString) {
        if there() {
            unsafe { msg_send![class!(NSTouchBar), presentSystemModalTouchBar: bar, systemTrayItemIdentifier: id] }
        }
    }

    pub fn shut(bar: &NSTouchBar) {
        if there() {
            unsafe { msg_send![class!(NSTouchBar), dismissSystemModalTouchBar: bar] }
        }
    }
}

struct Ivars {
    app: AppHandle,
    keys: RefCell<Vec<Press>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "OrbitTouchBar"]
    #[ivars = Ivars]
    struct Target;

    impl Target {
        #[unsafe(method(strip:))]
        fn strip(&self, _sender: Option<&AnyObject>) {
            BAR.with_borrow(|b| {
                if let Some(b) = b {
                    private::open(&b.bar, &NSString::from_str(STRIP));
                }
            });
        }

        #[unsafe(method(press:))]
        fn press(&self, sender: &NSButton) {
            self.run(sender.tag());
        }

        #[unsafe(method(hold:))]
        fn hold(&self, g: &NSGestureRecognizer) {
            if g.state() == NSGestureRecognizerState::Began && let Some(v) = g.view() {
                self.run(v.tag());
            }
        }
    }
);

impl Target {
    fn new(mtm: MainThreadMarker, app: AppHandle) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(Ivars { app, keys: RefCell::default() });
        unsafe { msg_send![super(this), init] }
    }

    fn run(&self, tag: isize) {
        let Some(press) = self.ivars().keys.borrow().get(tag as usize).cloned() else { return };
        let app = self.ivars().app.clone();
        // Orbit can take a moment to answer, and this is the main thread.
        std::thread::spawn(move || act(&app, press));
    }
}

fn act(app: &AppHandle, press: Press) {
    let core = app.state::<Arc<Core>>().inner().clone();
    core.state().on_hub = false;
    let done = match press {
        Press::OpenHere(card) => commands::open_card(&core, &card, "editor"),
        Press::Go(to) => {
            // Joining a meeting is the end of its reminder.
            let now = core.state().now().at;
            close_meetings(&core, now);
            commands::browse(app, &to)
        }
        Press::Orbit(op, args) => core.act(op, args).map(drop),
        Press::CloseMeeting(id) => {
            core.state().closed.push(id);
            Ok(())
        }
        Press::Capture => {
            let a = app.clone();
            let _ = app.run_on_main_thread(move || windows::capture(&a));
            Ok(())
        }
        Press::Hub => {
            let busy = {
                let mut s = core.state();
                s.on_hub = true;
                s.snapshot.as_ref().and_then(|x| x.agents.as_ref()).is_some_and(|a| !a.active.is_empty() || !a.asks.is_empty())
            };
            if !busy {
                core.state().on_hub = false;
                let a = app.clone();
                let _ = app.run_on_main_thread(move || windows::popover(&a, Some("hub")));
            }
            Ok(())
        }
        Press::Unlock => {
            let a = app.clone();
            let _ = app.run_on_main_thread(move || windows::popover(&a, None));
            Ok(())
        }
    };
    if done.is_err() {
        // The bar has no room to explain, the popover does.
        let a = app.clone();
        let _ = app.run_on_main_thread(move || windows::popover(&a, None));
    }
    show(app);
}

fn close_meetings(core: &Core, now: i64) {
    let mut s = core.state();
    let soon: Vec<_> = s.snapshot.iter().filter_map(|x| x.today.as_ref()).flat_map(|t| &t.events).filter(|e| (0..=today::OPENS * 60).contains(&(e.from - now))).map(|e| e.id()).collect();
    s.closed.extend(soon);
}

struct Shown {
    target: Retained<Target>,
    button: Retained<NSButton>,
    item: Retained<NSCustomTouchBarItem>,
    bar: Retained<NSTouchBar>,
    drawn: Option<Bar>,
    count: usize,
    /// In the Control Strip now.
    stays: bool,
    /// The meeting that the bar opened for by itself.
    opened: String,
}

thread_local!(static BAR: RefCell<Option<Shown>> = const { RefCell::new(None) });

pub fn start(app: &AppHandle) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let target = Target::new(mtm, app.clone());
    let image = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(include_bytes!("../icons/tray-mac.png"))).unwrap_or_default();
    image.setSize(NSSize::new(18.0, 18.0));
    image.setTemplate(true);
    let button = unsafe { NSButton::buttonWithTitle_image_target_action(ns_string!(""), &image, Some(&target), Some(sel!(strip:)), mtm) };
    button.setBezelColor(Some(&blue()));
    let item = NSCustomTouchBarItem::initWithIdentifier(NSCustomTouchBarItem::alloc(mtm), &NSString::from_str(STRIP));
    item.setView(&button);
    BAR.set(Some(Shown { target, button, item, bar: NSTouchBar::new(mtm), drawn: None, count: usize::MAX, stays: false, opened: String::new() }));
}

fn blue() -> Retained<NSColor> {
    NSColor::colorWithSRGBRed_green_blue_alpha(0.173, 0.298, 0.992, 1.0)
}

/// Called from the background with every news, draws only what is different.
pub fn update(app: &AppHandle) {
    let core = app.state::<Arc<Core>>();
    let (on, always, bar, count, soon) = {
        let mut s = core.state();
        s.closed.retain(|id| id.split(':').next().and_then(|t| t.parse::<i64>().ok()).is_some_and(|t| t > clock() - 3600));
        let now = s.now();
        let soon = if s.settings.on("today") && !s.hidden { today::soon(&now).map(|e| e.id()) } else { None };
        let count = s.snapshot.as_ref().and_then(|x| x.today.as_ref()).map_or(0, |t| t.total);
        (s.settings.on("touchbar"), s.settings.touch_always, modules::bar(&s.settings, &now), count, soon)
    };
    let _ = app.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else { return };
        BAR.with_borrow_mut(|b| {
            if let Some(b) = b {
                b.set(mtm, on, always, bar, count, soon);
            }
        });
    });
}

impl Shown {
    fn set(&mut self, mtm: MainThreadMarker, on: bool, always: bool, bar: Option<Bar>, count: usize, soon: Option<String>) {
        let id = NSString::from_str(STRIP);
        let stays = on && always && private::there();
        if stays != self.stays {
            if !stays {
                private::shut(&self.bar);
            }
            private::set(&self.item, &id, stays);
            self.stays = stays;
        }
        NSApplication::sharedApplication(mtm).setTouchBar((on && !stays).then_some(&*self.bar));
        if !on {
            return;
        }
        if count != self.count {
            self.button.setTitle(&NSString::from_str(&if count > 99 {
                "99+".into()
            } else if count > 0 {
                count.to_string()
            } else {
                String::new()
            }));
            self.button.setImagePosition(if count > 0 { NSCellImagePosition::ImageLeading } else { NSCellImagePosition::ImageOnly });
            self.count = count;
        }
        if bar != self.drawn {
            self.draw(mtm, bar.as_ref());
            self.drawn = bar;
        }
        // Once for each meeting. Closed, it stays closed.
        if let Some(m) = soon.filter(|m| *m != self.opened) {
            self.opened = m;
            if self.stays && !self.bar.isVisible() {
                private::open(&self.bar, &id);
            }
        }
    }

    fn draw(&self, mtm: MainThreadMarker, bar: Option<&Bar>) {
        let empty = vec![];
        let keys = bar.map_or(&empty, |b| &b.keys);
        *self.target.ivars().keys.borrow_mut() = keys.iter().map(|k| k.press.clone()).collect();
        let mut views: Vec<Retained<NSView>> = vec![words(mtm, bar.map_or("Orbit", |b| &b.title), bar.map_or("", |b| &b.note))];
        views.extend(keys.iter().enumerate().map(|(i, k)| self.key(mtm, i, k)));
        // A new name for each drawing, or the bar goes on showing the views from before.
        let round = clock();
        let mut ids: Vec<Retained<NSString>> = vec![];
        let mut items: Vec<Retained<NSTouchBarItem>> = vec![];
        for (i, v) in views.iter().enumerate() {
            let id = NSString::from_str(&format!("space.adityahimaone.orbit-desktop.{round}.{i}"));
            let item = NSCustomTouchBarItem::initWithIdentifier(NSCustomTouchBarItem::alloc(mtm), &id);
            item.setView(v);
            items.push(item.into_super());
            ids.push(id);
            if i == 0 {
                ids.push(unsafe { NSTouchBarItemIdentifierFlexibleSpace }.retain());
            }
        }
        self.bar.setTemplateItems(&NSSet::from_retained_slice(&items));
        self.bar.setDefaultItemIdentifiers(&NSArray::from_retained_slice(&ids));
    }

    fn key(&self, mtm: MainThreadMarker, i: usize, k: &Key) -> Retained<NSView> {
        // The one to hold does nothing on a tap, so a brush of the hand stops no agent.
        let action = if k.look == Look::Hold { None } else { Some(sel!(press:)) };
        let b = unsafe { NSButton::buttonWithTitle_target_action(&NSString::from_str(&k.label), Some(&self.target), action, mtm) };
        b.setTag(i as isize);
        match k.look {
            Look::Main => b.setBezelColor(Some(&blue())),
            Look::Hold => {
                b.setBezelColor(Some(&NSColor::colorWithSRGBRed_green_blue_alpha(0.45, 0.16, 0.09, 1.0)));
                let g = unsafe { NSPressGestureRecognizer::initWithTarget_action(NSPressGestureRecognizer::alloc(mtm), Some(&self.target), Some(sel!(hold:))) };
                g.setAllowedTouchTypes(NSTouchTypeMask::Direct);
                g.setMinimumPressDuration(HOLD_SECONDS);
                b.addGestureRecognizer(&g);
            }
            Look::Plain => {}
        }
        b.into_super().into_super()
    }
}

/// The name above a smaller line. A long one is cut, the buttons keep their room.
fn words(mtm: MainThreadMarker, title: &str, note: &str) -> Retained<NSView> {
    let line = |s: &str, size: f64, quiet: bool| {
        let (font, colour) = if quiet { (NSFont::systemFontOfSize(size), NSColor::secondaryLabelColor()) } else { (NSFont::boldSystemFontOfSize(size), NSColor::labelColor()) };
        let l = NSTextField::labelWithString(&NSString::from_str(s), mtm);
        l.setFont(Some(&font));
        l.setTextColor(Some(&colour));
        l.setLineBreakMode(NSLineBreakMode::ByTruncatingTail);
        l.setContentCompressionResistancePriority_forOrientation(250.0, objc2_app_kit::NSLayoutConstraintOrientation::Horizontal);
        let v: Retained<NSView> = l.into_super().into_super();
        v
    };
    if note.is_empty() {
        return line(title, 14.0, false);
    }
    let stack = NSStackView::stackViewWithViews(&NSArray::from_retained_slice(&[line(title, 12.0, false), line(note, 10.0, true)]), mtm);
    stack.setOrientation(NSUserInterfaceLayoutOrientation::Vertical);
    stack.setAlignment(objc2_app_kit::NSLayoutAttribute::Leading);
    stack.setSpacing(0.0);
    stack.into_super()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_models() {
        for yes in ["MacBookPro17,1", "Mac14,7", "MacBookPro16,1"] {
            assert!(known(yes), "{yes}");
        }
        for no in ["MacBookPro18,1", "Mac14,9", "MacBookAir10,1", "MacBookPro14,1", ""] {
            assert!(!known(no), "{no}");
        }
    }

    /// Tells in CI whether the undocumented part still exists on this version of macOS.
    #[test]
    fn control_strip_is_still_there() {
        assert!(strip(), "macOS dropped the Control Strip calls: the Touch Bar now only works with Orbit in front");
    }
}
