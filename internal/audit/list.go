package audit

import "context"

type Entry struct {
	Seq    int64  `json:"seq"`
	At     int64  `json:"at"`
	Actor  string `json:"actor"`
	Action string `json:"action"`
	Target string `json:"target"`
}

// List returns up to limit entries older than before (0 means newest first page).
func (l Log) List(ctx context.Context, before int64, limit int) ([]Entry, error) {
	rows, err := l.DB.QueryContext(ctx, `SELECT seq, at, actor, action, target FROM audit WHERE ? = 0 OR seq < ? ORDER BY seq DESC LIMIT ?`, before, before, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Entry{}
	for rows.Next() {
		var e Entry
		if err := rows.Scan(&e.Seq, &e.At, &e.Actor, &e.Action, &e.Target); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}
