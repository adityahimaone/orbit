import type en from './browser.en'

const id: typeof en = {
  browser: {
    lead: 'Browser yang dikendalikan agent-mu. Jalan di komputermu sendiri, dan bisa kamu tonton atau ambil alih kapan saja.',
    hubOff: 'MCP hub sedang mati, padahal browser dijangkau lewat situ. Nyalakan di Pengaturan, Modul.',
    setupTitle: 'Hubungkan browser', setupLead: 'Jalankan orbit-browser di komputer yang punya Docker, lalu bagikan lewat Orbit Link. Langkahnya ada di README repository orbit-browser.',
    openHub: 'Buka Komputer',
    off: 'Server ini dimatikan di MCP hub.', read: 'Dibaca {{age}}', neverRead: 'Belum dibaca', old: 'Terakhir dibaca {{age}}. {{reason}}',
    stopAll: 'Hentikan semua', stoppedAll: 'Semua browser dihentikan.',
    running: 'Berjalan', noneRunning: 'Tidak ada browser yang berjalan.', startedAt: 'mulai {{age}}',
    working: 'Dipegang agent', waiting: 'Menunggumu: {{reason}}',
    watch: 'Tonton', watchTitle: 'Tampilan langsung', watchLead: 'Terbuka di tab baru. Kamu bisa klik dan mengetik di sana.', openLive: 'Buka tampilan langsung', ready: 'Tampilan langsung siap.',
    resume: 'Kembalikan', resumeTitle: 'Kembalikan ke agent', note: 'Pesan untuk agent (opsional)', resumed: 'Sudah dikembalikan.',
    stop: 'Hentikan', stopped: 'Browser dihentikan. Login-nya tersimpan.',
    profiles: 'Profil', noProfiles: 'Belum ada profil. Satu profil menyimpan login sendiri dan menentukan ke mana agent boleh pergi.', add: 'Profil baru', edit: 'Ubah', remove: 'Hapus', open: 'Jalankan', opened: 'Browser dijalankan.',
    removeTitle: 'Hapus {{name}}?', removeText: 'Cookie dan login-nya dihapus dari komputer itu. Tidak bisa dibatalkan.', removed: 'Profil dihapus.', saved: 'Profil disimpan.',
    name: 'Nama', id: 'Id', idHint: 'Huruf kecil, angka, dan tanda hubung', level: 'Yang boleh dilakukan agent', route: 'Keluar lewat',
    levelName: { sandbox: 'Sandbox', 'signed-in': 'Sudah login', watch: 'Hanya lihat' },
    levelNote: { sandbox: 'Semua situs dan semua alat, tanpa akun.', 'signed-in': 'Hanya situs di bawah. Bisa klik dan mengetik, tidak bisa menjalankan script.', watch: 'Bisa membuka dan membaca halaman, itu saja.' },
    routeDirect: 'Komputer itu sendiri',
    domains: 'Situs', domainsHint: 'example.com, lalu Enter',
    accounts: 'Akun dari Bitwarden', accountsOff: 'Bitwarden belum diatur di komputer itu.', addAccount: 'Tambah akun', removeAccount: 'Hapus akun', accountId: 'Id', accountLabel: 'Label', accountItem: 'Id item Bitwarden',
    activity: 'Aktivitas', noActivity: 'Belum ada.', ok: 'Berhasil', failed: 'Gagal',
  },
  errors: {
    browser_hub_off: 'MCP hub sedang mati.', browser_not_shared: 'Ini diblokir di MCP hub, atau komputernya tidak membagikannya.', browser_sign_in: 'Browser menolak token. Cek ORBIT_BROWSER_TOKEN di komputer itu.',
    browser_refused: 'Browser menolak ini.', browser_full: 'Semua sesi browser sedang dipakai. Hentikan satu dulu.', browser_route: 'Komputer itu tidak punya rute tersebut.', browser_gone: 'Browser ini sudah tidak berjalan.', browser_domains: 'Situs ditulis sebagai nama host saja seperti example.com, dan profil yang sudah login butuh minimal satu.', browser_unclear: 'Browser memberi jawaban yang tidak dipahami Orbit.',
  },
}
export default id
