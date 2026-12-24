package cloudflare

import (
	"context"

	"github.com/adityahimaone/orbit/internal/module"
)

// Samples counts hostnames that answered, from live checks only.
func (m *Module) Samples(ctx context.Context, src module.Sources) (map[string]float64, error) {
	v, err := m.view(ctx, src)
	if err != nil || len(v.Hosts) == 0 {
		return map[string]float64{}, err
	}
	up := 0
	for _, h := range v.Hosts {
		if h.Status > 0 && h.Status < 500 {
			up++
		}
	}
	return map[string]float64{"hosts.up": float64(up)}, nil
}
