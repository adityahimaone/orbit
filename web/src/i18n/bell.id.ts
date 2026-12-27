import type en from './bell.en'

export default {
  bell: {
    actions: 'Aksi untuk {{title}}', viewAll: 'Lihat semua', category: 'Kategori', tab: { all: 'Semua', security: 'Keamanan', system: 'Sistem', email: 'Email', data: 'Data', agents: 'Agen' },
    markAll: 'Tandai semua dibaca', allRead: 'Semua dibaca', markRead: 'Tandai dibaca', settings: 'Atur lonceng', open: 'Masih terbuka', happened: 'Sudah terjadi', fine: 'Tidak ada masalah di sini.', quiet: 'Tidak ada yang baru dalam 30 hari.',
    openPage: 'Buka', snooze: 'Tunda', mute: 'Bisukan jenis ini', muted: 'Dibisukan', unmute: 'Bunyikan lagi', times: '{{count}} kali', new: 'baru', resolved: 'Selesai: {{title}}',
    code: {
      passkey_added: 'Passkey baru ditambahkan: {{label}}', pin_removed: 'PIN dihapus setelah lima kali salah',
      upstream_cut: '{{name}} diputus', upstream_restored: '{{name}} berfungsi lagi',
      mail_new_urgent_one: '1 email mendesak baru', mail_new_urgent_other: '{{count}} email mendesak baru',
      mail_new_urgent_work_one: '1 email kerja mendesak', mail_new_urgent_work_other: '{{count}} email kerja mendesak',
      run_done: 'Run siap ditinjau: {{title}}', run_failed: 'Run gagal: {{title}}', run_asks: 'Run bertanya: {{title}}', run_allow: 'Run menunggu izinmu: {{title}}',
    },
    kind: { passkey_added: 'passkey baru', pin_removed: 'PIN yang dihapus', upstream_cut: 'layanan diputus', upstream_restored: 'layanan pulih', mail_new_urgent: 'email mendesak baru', mail_new_urgent_work: 'email kerja mendesak baru', run_done: 'run selesai', run_failed: 'run gagal', run_asks: 'run yang bertanya', run_allow: 'run yang menunggu izin' },
  },
} satisfies typeof en
