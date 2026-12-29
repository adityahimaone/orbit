package link

import (
	"slices"
	"testing"
)

func TestDshModelsAreReadFromTheProfile(t *testing.T) {
	got := parseDshModels(`- id: llm-pi-ai
  config:
    providers:
      gateway:
        apiKeyEnv: GATEWAY_KEY
        baseURL: https://gateway.example/v1
        models:
          - id: vendor/big
          - id: main
            input: [text, image]
          - id: "cheap"
      other:
        models:
        - id: one
        headers:
          - id: not-a-model
- id: tools
  config:
    models:
      - id: not-a-model-either
`)
	var ids []string
	for _, m := range got {
		ids = append(ids, m.ID)
	}
	want := []string{"gateway/main", "gateway/cheap", "other/one", "gateway/vendor/big"}
	if !slices.Equal(ids, want) {
		t.Fatalf("got %v, want %v", ids, want)
	}
}
