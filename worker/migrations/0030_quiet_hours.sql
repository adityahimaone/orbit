-- One statement per line: the test harness splits on line ends.
-- Quiet hours are settings now. The old columns stay, so that an older Worker keeps working.
INSERT OR IGNORE INTO settings (key, value) SELECT 'notifications.quiet.on', 'false' FROM alert_config WHERE quiet = 0;
INSERT OR IGNORE INTO settings (key, value) SELECT 'notifications.quiet.from', CAST(quiet_from AS TEXT) FROM alert_config WHERE quiet_from <> 22;
INSERT OR IGNORE INTO settings (key, value) SELECT 'notifications.quiet.to', CAST(quiet_to AS TEXT) FROM alert_config WHERE quiet_to <> 7;
