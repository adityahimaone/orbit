export default {
  net: {
    title: 'Koneksi', note: 'Ping dari VPS ke device ini, bukan dari browser ini.', range: 'Rentang',
    ranges: { h1: '1 jam', h6: '6 jam', h48: '48 jam', d90: '90 hari' },
    now: 'Sekarang', median: 'Median', p95: 'Persentil 95', loss: 'Hilang', via: 'Jalur',
    path: { direct: 'Langsung', derp: 'Relay (DERP)', peer: 'Peer relay' },
    live: 'Live, diperbarui tiap 10 detik', delayed: 'Diperbarui tiap menit', quiet: 'Belum ada ping di rentang ini. Agent di VPS yang mengirim; perbarui orbit-agent kalau masih versi lama.',
    noAnswer: 'Tidak menjawab', chart: 'Ping ke {{name}} selama {{range}}',
    power: {
      title: 'Daya', note: 'Lewat smart plug, dijalankan VPS.', on: 'Nyalakan', shutdown: 'Matikan', cut: 'Putus stopkontak',
      plug: 'Plug', plugOn: 'Nyala', plugOff: 'Mati', draw: 'Daya sekarang', today: 'Hari ini', days: '{{days}} hari terakhir', started: 'Dimulai', busy: 'Sedang jalan. Bisa beberapa menit.',
      done: 'Aksi terakhir selesai {{at}}', failed: 'Aksi terakhir gagal {{at}}',
      onText: 'Nyalakan {{name}}. Plug dimatikan lalu dinyalakan lagi kalau komputernya tidak menjawab.', shutdownText: 'Minta {{name}} shutdown. Kerjaan yang belum disimpan di sana hilang.',
      cutText: 'Ini memutus listrik {{name}} seketika. Komputer yang masih nyala bisa kehilangan data.', type: 'Ketik {{name}} untuk konfirmasi',
    },
    term: {
      heading: 'Terminal', note: 'Lewat ssh di VPS. Minta passkey atau PIN setiap kali; yang dicatat hanya bahwa ada sesi, bukan ketikannya.',
      open: 'Buka {{name}}', opening: 'Membuka', title: 'Terminal: {{name}}', close: 'Tutup sesi', closeAll: 'Tutup semua sesi', closedAll: 'Semua sesi ditutup', ended: 'Sesi selesai', confirm: 'Shell bisa melakukan apa pun yang bisa dilakukan user ssh-nya. Pastikan ini kamu.', off: 'Belum disiapkan untuk device ini', how: 'Supaya bisa membuka shell di {{name}}, tambahkan ke link.json Orbit Link di komputer yang menjalankan ssh (VPS), lalu restart. User ssh di situ harus bisa masuk pakai key.',
    },
    processor: 'Pemakaian prosesor', use: 'Sekarang', uptime: 'Sudah nyala', gpuUse: 'Pemakaian GPU', gpuText: '{{util}}% · {{temp}} °C · {{used}} dari {{total}}', battery: 'Baterai', charging: '{{pct}}%, mengisi', onBattery: '{{pct}}%', measured: 'Diukur Orbit Link {{age}}',
    cpu: 'Prosesor', cores: '{{cores}} thread', memory: 'Memori', disk: 'Disk', gpu: 'Grafis', system: 'Sistem', relay: 'Relay terdekat', exit: 'Exit node', exitOffered: 'Tersedia', full: 'Dengan laju ini disk penuh sekitar {{days}} hari lagi', specs: 'Hardware',
  },
}
