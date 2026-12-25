export default {
  net: {
    title: 'Koneksi', note: 'Ping dari VPS ke device ini, bukan dari browser ini.', range: 'Rentang',
    ranges: { h1: '1 jam', h6: '6 jam', h48: '48 jam', d90: '90 hari' },
    now: 'Sekarang', median: 'Median', p95: 'Persentil 95', loss: 'Hilang', via: 'Jalur',
    path: { direct: 'Langsung', derp: 'Relay (DERP)', peer: 'Peer relay' },
    live: 'Live, diperbarui tiap 10 detik', delayed: 'Diperbarui tiap menit', quiet: 'Belum ada ping di rentang ini. Agent di VPS yang mengirim; perbarui orbit-agent kalau masih versi lama.',
    noAnswer: 'Tidak menjawab', chart: 'Ping ke {{name}} selama {{range}}',
    cpu: 'Prosesor', cores: '{{cores}} thread', memory: 'Memori', disk: 'Disk', gpu: 'Grafis', system: 'Sistem', relay: 'Relay terdekat', specs: 'Hardware',
  },
}
