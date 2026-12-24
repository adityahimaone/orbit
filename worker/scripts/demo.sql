-- Sample rows for local development: wrangler d1 execute orbit --local --file scripts/demo.sql
INSERT OR REPLACE INTO places VALUES ('vps-sg', 1.35, 103.8), ('tokyo', 35.7, 139.7), ('germany', 50.1, 8.7), ('us-sandbox', 39, -77), ('macbook', -6.2, 106.8), ('windows', -6.2, 106.8);
INSERT INTO renewals (name, due, cycle, amount) SELECT 'AI subscription', date('now', '+3 days'), 'monthly', 'USD 20' WHERE NOT EXISTS (SELECT 1 FROM renewals WHERE name = 'AI subscription');
INSERT INTO renewals (name, due, cycle, amount) SELECT 'Domain', date('now', '+40 days'), 'yearly', '' WHERE NOT EXISTS (SELECT 1 FROM renewals WHERE name = 'Domain');
