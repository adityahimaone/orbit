package link

func foreign(string) string { return "" }

// sameOwner has nothing to do: files belong to the user of the folder.
func sameOwner(string, string) error { return nil }
