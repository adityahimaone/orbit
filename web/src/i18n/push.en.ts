// Words for notifications on the owner's devices: a settings page and one line on Today.
export default {
  errors: {
    push_unknown_service: 'Orbit does not know the notification service of this browser.',
    push_too_many: 'At most five browsers can get notifications. Remove one first.',
    push_no_key: 'Start again: the key for notifications is missing.',
    push_no_device: 'No browser is ready for notifications. Switch one on first.',
    push_failed: 'No device could be reached. The reason is next to each one.',
  },
  push: {
    title: 'Your devices', this: 'This browser', enable: 'Notify me here', disable: 'Remove', settings: 'Settings', test: 'Send a test', tested: 'Test sent.',
    isOn: 'Notifications are on for this browser.', isOff: 'Removed.', denied: 'The browser did not allow notifications.', named: '{{app}} on {{os}}', other: 'Browser',
    here: {
      off: 'Reminders, urgent problems and approvals arrive here, also when Orbit is closed.', blocked: 'Notifications are blocked for Orbit. Allow them in the site settings of this browser, then come back.',
      unsupported: 'This browser cannot show notifications from a website.', install: 'On an iPhone or iPad, add Orbit to the home screen with Share, then open it from there.',
    },
    invite: 'Get a reminder before each meeting, also when Orbit is closed.', last: 'Last notification {{age}}', never: 'Ready, nothing sent yet', failed: 'The last one failed: {{error}}',
  },
}
