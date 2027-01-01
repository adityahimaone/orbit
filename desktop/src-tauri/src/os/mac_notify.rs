//! Notifications with buttons on a Mac. macOS only gives them to an app in a bundle, so a build
//! that runs from the terminal has none.
use crate::{
    modules::{Look, Note, Press},
    press,
};
use block2::{DynBlock, RcBlock};
use objc2::{
    AnyThread, DefinedClass, define_class, msg_send,
    rc::Retained,
    runtime::{Bool, ProtocolObject},
};
use objc2_foundation::{NSArray, NSBundle, NSError, NSObject, NSObjectProtocol, NSSet, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification, UNNotificationAction, UNNotificationActionOptions, UNNotificationCategory,
    UNNotificationCategoryOptions, UNNotificationDismissActionIdentifier, UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse, UNNotificationSettings,
    UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use std::{
    collections::HashMap,
    sync::{Mutex, MutexGuard, OnceLock},
};
use tauri::AppHandle;

/// The notes that stand there now.
static NOTES: Mutex<Option<HashMap<String, Note>>> = Mutex::new(None);

/// The ids that macOS did not take, and why. It answers later.
static FAILED: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());
/// What the owner said when macOS asked.
static ALLOWED: Mutex<&str> = Mutex::new("unknown");

pub fn failed() -> Vec<(String, String)> {
    std::mem::take(&mut *FAILED.lock().unwrap_or_else(|e| e.into_inner()))
}

pub fn permission() -> &'static str {
    let Some(center) = center() else { return "no_bundle" };
    // The owner may change it in System Settings at any time, so it is asked again.
    let heard = RcBlock::new(|s: std::ptr::NonNull<UNNotificationSettings>| {
        let status = unsafe { s.as_ref() }.authorizationStatus();
        *ALLOWED.lock().unwrap_or_else(|e| e.into_inner()) = match status {
            UNAuthorizationStatus::Authorized | UNAuthorizationStatus::Provisional => "granted",
            UNAuthorizationStatus::Denied => "denied",
            _ => "unknown",
        };
    });
    center.getNotificationSettingsWithCompletionHandler(&heard);
    *ALLOWED.lock().unwrap_or_else(|e| e.into_inner())
}

fn notes() -> MutexGuard<'static, Option<HashMap<String, Note>>> {
    NOTES.lock().unwrap_or_else(|e| e.into_inner())
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "OrbitNotes"]
    #[ivars = AppHandle]
    struct Heard;

    unsafe impl NSObjectProtocol for Heard {}

    unsafe impl UNUserNotificationCenterDelegate for Heard {
        // The app is never in front in the way macOS means it, so it shows them always.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(&self, _center: &UNUserNotificationCenter, _note: &UNNotification, done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>) {
            done.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List | UNNotificationPresentationOptions::Sound,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(&self, _center: &UNUserNotificationCenter, answer: &UNNotificationResponse, done: &DynBlock<dyn Fn()>) {
            let (id, key) = (answer.notification().request().identifier().to_string(), answer.actionIdentifier());
            if *key != *unsafe { UNNotificationDismissActionIdentifier } {
                // One from before a restart is not known here, but what it was about is in the popover.
                let press =
                    notes().as_ref().and_then(|n| n.get(&id)).map_or(Press::Today, |n| key.to_string().parse::<usize>().ok().and_then(|i| n.keys.get(i)).map_or(n.open.clone(), |k| k.press.clone()));
                press::act(self.ivars(), press);
            }
            done.call(());
        }
    }
);

struct Center {
    center: Retained<UNUserNotificationCenter>,
    _heard: Retained<Heard>,
}
// Apple allows both to be used from any thread, and the class above has no state that changes.
unsafe impl Send for Center {}
unsafe impl Sync for Center {}

static CENTER: OnceLock<Option<Center>> = OnceLock::new();

fn center() -> Option<&'static UNUserNotificationCenter> {
    CENTER.get()?.as_ref().map(|c| &*c.center)
}

/// Asks for the permission, the first time that the module is on.
pub fn ready(app: &AppHandle, on: bool) {
    if !on {
        return;
    }
    CENTER.get_or_init(|| {
        // Without a bundle, asking for the center ends the program.
        let bundle = NSBundle::mainBundle();
        if bundle.bundleIdentifier().is_none() || !bundle.bundlePath().to_string().ends_with(".app") {
            return None;
        }
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let this = Heard::alloc().set_ivars(app.clone());
        let heard: Retained<Heard> = unsafe { msg_send![super(this), init] };
        center.setDelegate(Some(ProtocolObject::from_ref(&*heard)));
        let answered = RcBlock::new(|_: Bool, _: *mut NSError| {});
        center.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound, &answered);
        Some(Center { center, _heard: heard })
    });
}

/// The buttons of a note are a category of their own, because each has other ones.
fn category(n: &Note) -> Retained<UNNotificationCategory> {
    let keys: Vec<_> = n
        .keys
        .iter()
        .enumerate()
        .map(|(i, k)| {
            // What changes something in Orbit asks for the owner when the screen is locked.
            let mut o = UNNotificationActionOptions::AuthenticationRequired;
            if k.look == Look::Hold {
                o |= UNNotificationActionOptions::Destructive;
            }
            UNNotificationAction::actionWithIdentifier_title_options(&NSString::from_str(&i.to_string()), &NSString::from_str(&k.label), o)
        })
        .collect();
    UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(
        &NSString::from_str(&n.id),
        &NSArray::from_retained_slice(&keys),
        &NSArray::new(),
        UNNotificationCategoryOptions::empty(),
    )
}

pub fn post(_app: &AppHandle, note: Note, sound: bool) -> Result<(), String> {
    let center = center().ok_or("no_bundle")?;
    let mut all = notes();
    let all = all.get_or_insert_default();
    all.insert(note.id.clone(), note.clone());
    let kinds: Vec<_> = all.values().map(category).collect();
    center.setNotificationCategories(&NSSet::from_retained_slice(&kinds));
    let c = UNMutableNotificationContent::new();
    c.setTitle(&NSString::from_str(&note.title));
    c.setBody(&NSString::from_str(&note.body));
    c.setCategoryIdentifier(&NSString::from_str(&note.id));
    if sound {
        c.setSound(Some(&UNNotificationSound::defaultSound()));
    }
    let r = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&note.id), &c, None);
    let id = note.id.clone();
    let done = RcBlock::new(move |e: *mut NSError| {
        if let Some(e) = unsafe { e.as_ref() } {
            FAILED.lock().unwrap_or_else(|x| x.into_inner()).push((id.clone(), e.localizedDescription().to_string()));
        }
    });
    center.addNotificationRequest_withCompletionHandler(&r, Some(&done));
    // Without the permission it takes them and shows nothing.
    match permission() {
        "denied" => Err("denied".into()),
        _ => Ok(()),
    }
}

/// Takes away what is over, such as a question that was answered elsewhere.
pub fn clear(ids: &[String]) {
    let Some(center) = center().filter(|_| !ids.is_empty()) else { return };
    if let Some(n) = notes().as_mut() {
        n.retain(|id, _| !ids.contains(id));
    }
    let ids: Vec<_> = ids.iter().map(|i| NSString::from_str(i)).collect();
    center.removeDeliveredNotificationsWithIdentifiers(&NSArray::from_retained_slice(&ids));
}
