-- Where to sign in for an API that has no way to say so itself: two addresses and the scopes, none of it secret.
ALTER TABLE apis ADD COLUMN sign_in TEXT;
