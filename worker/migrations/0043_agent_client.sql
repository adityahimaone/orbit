-- Which assistant a connection was made for. It only picks the icon and the setup steps shown.
ALTER TABLE agents ADD COLUMN client TEXT NOT NULL DEFAULT '';
