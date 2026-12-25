import type en from './push.en'

export default {
  errors: {
    push_unknown_service: 'Orbit tidak mengenal layanan notifikasi browser ini.',
    push_too_many: 'Paling banyak lima browser bisa menerima notifikasi. Hapus satu dulu.',
    push_no_key: 'Mulai lagi: kunci notifikasi belum ada.',
    push_no_device: 'Belum ada browser yang siap. Nyalakan satu dulu.',
    push_failed: 'Tidak ada perangkat yang terjangkau. Alasannya ada di tiap perangkat.',
  },
  push: {
    title: 'Perangkatmu', this: 'Browser ini', enable: 'Beri tahu di sini', disable: 'Hapus', settings: 'Pengaturan', test: 'Kirim tes', tested: 'Tes terkirim.',
    isOn: 'Notifikasi aktif di browser ini.', isOff: 'Dihapus.', denied: 'Browser tidak mengizinkan notifikasi.', named: '{{app}} di {{os}}', other: 'Browser',
    here: {
      off: 'Pengingat, masalah mendesak, dan persetujuan masuk ke sini, juga saat Orbit ditutup.', blocked: 'Notifikasi diblokir untuk Orbit. Izinkan di pengaturan situs browser ini, lalu kembali.',
      unsupported: 'Browser ini tidak bisa menampilkan notifikasi dari situs web.', install: 'Di iPhone atau iPad, tambahkan Orbit ke layar utama lewat Bagikan, lalu buka dari sana.',
    },
    invite: 'Dapat pengingat sebelum tiap rapat, juga saat Orbit ditutup.', last: 'Notifikasi terakhir {{age}}', never: 'Siap, belum ada yang dikirim', failed: 'Yang terakhir gagal: {{error}}',
  },
} satisfies typeof en
