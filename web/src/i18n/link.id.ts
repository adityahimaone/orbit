import type en from './link.en'

export default {
  link: {
    off: { title: 'Izinkan edit dari Orbit', old: 'Orbit Link di komputer ini versi lama. Pasang versi terbaru dulu di sana, lalu kembali ke sini.', text: 'Jalankan ini sekali di {{name}}. Bagian publik passkey-mu disimpan di sana, supaya komputernya bisa membedakan tanda tanganmu dari orang lain.', how: 'Setelah passkey', direct: 'Terapkan semua', confirm: 'Akses baru tanya di sana',
      directNote: 'Semua perubahan berlaku dalam hitungan detik. Kalau Orbit sendiri dibobol, ia bisa menampilkan satu perubahan tapi menyuruhmu menandatangani yang lain.', confirmNote: 'Perubahan yang mengurangi akses langsung berlaku. Server, folder, host, atau perintah baru juga menunggu orbit-link approve di komputernya. Ini tetap berlaku walau Orbit sendiri dibobol.',
      command: 'Perintah', server: 'Di server Linux, tambahkan sudo di depan.', passkeys: 'Passkey di dalamnya: {{list}}. Jalankan lagi setelah menambah atau menghapus passkey.', stop: 'orbit-link manage off menghentikannya kapan saja.', offline: 'Komputer ini offline. Bisa diedit saat tersambung.' },
    open: 'Buka link.json', openNote: 'Isinya nama folder, host, dan perintah di komputer ini, jadi Orbit memastikan dulu ini kamu.', opened: 'link.json dibuka.', readonly: 'Orbit Link tidak bisa menulis file ini. Jalankan orbit-link manage lagi di komputernya, atau izinkan user-nya menulis di folder itu.',
    waiting: 'Ada perubahan bertanda tangan yang menunggu di komputernya. Jalankan orbit-link approve di sana. Simpan baru akan menggantikannya.', missing: 'Belum ada nilai di komputernya untuk {{names}}. Isi di sana dengan orbit-link set NAMA (di server Linux, di link.env).', noForms: 'Formulir tidak bisa menampilkan teks ini. Perbaiki dulu di sini.',
    view: 'Tampilan', forms: 'Formulir', json: 'JSON', text: 'Teks link.json', textHint: 'JSON',
    mode: { direct: 'Berlaku langsung setelah passkey', confirm: 'Akses baru juga perlu persetujuan di komputernya' },
    runs: 'Folder untuk harness', runsNote: 'Tempat Claude Code, Command Code, atau DeepSeek Harness boleh mengerjakan kartu.', runsEmpty: 'Belum ada folder. Orbit tidak bisa menjalankan harness di sini.',
    servers: 'Server MCP', serversNote: 'Program dan alamat di komputer ini yang boleh dipakai agent lewat Orbit.', serversEmpty: 'Tidak ada server yang dibagikan.',
    terminals: 'Terminal', terminalsNote: 'Host yang shell-nya bisa kamu buka dari Devices. Siapa pun yang masuk bisa melakukan semua yang user itu bisa.', terminalsEmpty: 'Belum ada terminal.',
    power: 'Daya', powerNote: 'Perintah untuk menyalakan atau mematikan komputer. Masing-masing perlu path lengkap.', powerEmpty: 'Tidak ada yang bisa dinyalakan atau dimatikan.',
    probes: 'Server yang diukur', probesNote: 'Server Linux tanpa Orbit Link yang dibaca komputer ini lewat ssh.', probesEmpty: 'Tidak ada server lain.',
    metrics: 'Kirim ke Orbit seberapa sibuk dan penuh komputer ini', other: 'Komputer ini',
    add: 'Tambah', added: 'Baru', remove: 'Hapus', removeNamed: 'Hapus {{name}}',
    id: 'Nama (a-z, 0-9, -)', path: 'Path lengkap folder', harness: 'Harness', permission: 'Izin', permissions: { plan: 'Hanya membuat rencana', default: 'Tidak ada yang butuh izin', 'accept-edits': 'Mengedit file', full: 'Semua, termasuk perintah' }, parallel: 'Run sekaligus', minutes: 'Menit per run',
    kind: 'Diakses lewat', kinds: { command: 'Program', url: 'Alamat', socket: 'Unix socket' }, command: 'Program dan argumen, satu per baris', url: 'Alamat', socket: 'Socket', socketPath: 'Path (bawaan /mcp)', bearer: 'Nama variabel token', secrets: 'Nama secret, satu per baris', env: 'Pengaturan biasa, NAMA=nilai per baris', tools: 'Tool yang boleh dilihat Orbit, satu per baris. * berarti semua', hint: 'Satu per baris',
    device: 'Nama di Tailscale', ssh: 'Host ssh atau user@host', on: 'Nyalakan', shutdown: 'Matikan', cut: 'Putus listrik', live: 'Baca colokan', energy: 'Baca riwayat', tariff: 'Harga per kWh',
    older: 'Versi sebelumnya', olderNote: 'Komputernya menyimpan 10 versi terakhir. Memuat versi lama hanya mengisi editor.', load: 'Muat', loaded: 'Dimuat ke editor. Tinjau untuk menyimpan.',
    dirty: 'Belum disimpan', clean: 'Tidak ada perubahan', discard: 'Buang', review: 'Tinjau perubahan', checked: 'Sudah dicek di komputernya.',
    confirmTitle: 'Simpan di {{name}}?', none: 'Hanya tata letak teksnya yang berubah.', opens: 'Akses bertambah', less: 'Tanpa akses baru', waits: 'Ini menambah akses Orbit, jadi setelah passkey masih menunggu orbit-link approve di komputernya.', sign: 'Tanda tangani dengan passkey dan simpan', pin: 'Menyimpan butuh passkey. Komputernya tidak bisa memeriksa PIN.',
    saved: 'Tersimpan. Komputernya memakai ini dalam hitungan detik, atau setelah run yang sedang jalan selesai.', sent: 'Sudah ditandatangani. Sekarang jalankan orbit-link approve di komputernya.', keyless: 'Komputer ini tidak lagi mengenal passkey Orbit mana pun. Jalankan lagi perintahnya di sana.',
    changedThere: 'link.json berubah di komputernya. Teksmu tetap ada: tinjau lagi, sekarang dibandingkan dengan versi yang lebih baru.', again: 'Buka lagi untuk melanjutkan. Teksmu tetap ada.',
    kindOf: { added: 'Baru', removed: 'Dihapus', changed: 'Berubah' }, part: { servers: 'Server MCP', runs: 'Folder', power: 'Daya', terminals: 'Terminal', probes: 'Server yang diukur', metrics: 'Pengukuran komputer ini', file: 'File yang tadinya tidak bisa dibaca' },
  },
  errors: {
    config_off: 'Komputer ini tidak mengizinkan Orbit mengubah link.json.', config_expired: 'Terlalu lama. Coba lagi.', config_changed: 'link.json berubah di komputernya sementara ini.', config_readonly: 'Orbit Link tidak bisa menulis link.json di sana.', config_proof: 'Passkey itu ditolak. Pakai yang dikenal komputer ini, atau jalankan lagi perintah orbit-link manage di sana.',
  },
} satisfies typeof en
