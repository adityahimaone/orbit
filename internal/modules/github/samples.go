package github

import (
	"context"

	"github.com/adityahimaone/orbit/internal/module"
)

// Samples counts known high and critical alerts, from live data only.
func (m *Module) Samples(ctx context.Context, src module.Sources) (map[string]float64, error) {
	v, err := m.view(ctx, src)
	if err != nil || v.Data == nil {
		return map[string]float64{}, err
	}
	n, known := 0, false
	for _, r := range v.Data.Repos {
		if r.Alerts != nil {
			n, known = n+*r.Alerts, true
		}
	}
	if !known {
		return map[string]float64{}, nil
	}
	return map[string]float64{"github.alerts": float64(n)}, nil
}
