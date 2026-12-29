import type en from './office.en'

const id: typeof en = {
  office: {
    lead: 'Perusahaan tempat kamu bekerja. Hanya baca: Orbit tidak pernah mengubah apa pun di alat mereka.',
    add: 'Tambah perusahaan', addTitle: 'Tambah perusahaan', editTitle: 'Ubah perusahaan', note: 'Catatan', noteHint: 'Misalnya peranmu. Boleh kosong.',
    empty: 'Belum ada perusahaan. Tambahkan satu, lalu pasang alat kerjanya.', noPlugins: 'Belum ada yang dipasang.',
    open: 'Buka', back: 'Semua perusahaan',
    removeTitle: 'Hapus {{name}}?', removeText: 'Semua item yang pernah dikirim alatnya ikut terhapus. Tidak bisa dibatalkan.', removed: 'Perusahaan dihapus',
    plug: 'Tambah {{name}}', plugTitle: 'Plugin {{name}}', link: 'Alamat web', linkHint: { taiga: 'Tempel alamat satu board dari browser. Board lainnya dicari sendiri oleh konektor.', gitlab: 'Tempel halaman profilmu, atau halaman awal GitLab.' },
    unplugTitle: 'Lepas {{name}}?', unplugText: 'Item yang pernah dikirim ikut terhapus.', unplugged: 'Plugin dilepas', remove: 'Lepas', connect: 'Hubungkan Mac', connector: 'Konektor', update: 'Perbarui konektor',
    waiting: 'Belum ada yang diterima', live: 'Dikirim {{age}}', stale: 'Data lama, dikirim {{age}}',
    error: { auth_failed: 'Login ditolak, jadi konektor istirahat 6 jam supaya akunmu tidak terkunci. Jalankan lagi perintah konektor untuk memasukkan token atau password baru.', unreachable: 'Percobaan terakhir tidak bisa menjangkau server. Apakah komputer itu di jaringan kantor?', bad_answer: 'Percobaan terakhir mendapat jawaban yang tidak dipahami konektor.' },
    section: { story: 'Story', task: 'Task', issue: 'Issue', review: 'Perlu direview', mr: 'Merge request saya', todo: 'To-do', event: 'Aktivitas terbaru' },
    cut: 'Masih ada lagi: hanya {{count}} item yang dikirim, dari yang terbaru.',
    none: 'Tidak ada yang terbuka.', noTitle: { off: 'Judul ditahan', pending: 'Judul menyusul di pembacaan berikutnya', old: 'Judul belum ada: perbarui konektor', on: 'Tanpa judul' }, read: 'Detail', openIn: 'Buka di {{name}}', due: 'tenggat {{date}}', more_one: '{{count}} lagi', more_other: '{{count}} lagi', less: 'Ringkas',
    next: 'Berikutnya', nextNote: 'Terlambat, tenggat 3 hari, atau menunggu kamu', reason: { overdue: 'Terlambat', due: 'Segera tenggat', review: 'Perlu direview', todo: 'To-do' },
    trouble: {
      new: 'Belum ada komputer yang terhubung untuk {{name}}. Satu perintah di Mac sudah cukup.',
      no_setup: 'Mac terhubung, tetapi belum punya login {{name}}. Jalankan perintah konektor di sana untuk menambahkannya.',
      away: 'Konektor terakhir terdengar {{age}}. Mac sedang tidur atau offline, atau konektornya berhenti.',
      no_vpn: 'Mac terhubung, tetapi VPN kantornya belum. {{name}} dibaca dalam semenit setelah VPN tersambung.',
      unreachable: 'VPN kantor tersambung, tetapi {{name}} tidak menjawab. Dicoba lagi tiap menit.',
      reading: 'Terhubung. Item pertama {{name}} tiba dalam satu dua menit.',
    },
    words: { off: 'Judul dan deskripsi ditahan', pending: 'Diizinkan, sedang menyusul', old: 'Diizinkan, tetapi konektornya terlalu lama', on: 'Judul dan deskripsi dikirim' },
    wordsWhy: {
      off: 'Kamu belum mengizinkannya untuk {{name}}, jadi tidak pernah keluar dari Mac. Orbit hanya menerima referensi, status, proyek, tanggal, dan tautan.',
      pending: 'Diizinkan {{date}}. Item yang sudah ada dilengkapi di pembacaan berikutnya, semenit setelah Mac tersambung ke VPN kantor.',
      old: 'Diizinkan {{date}}. Konektor di Mac dibuat sebelum sakelar ini ada. Setelah diperbarui, item yang ada akan dilengkapi.',
      on: 'Diizinkan {{date}}. Saat dihentikan, Orbit menghapus yang sudah ada.',
    },
    allow: 'Izinkan', allowTitle: 'Kirim judul dan deskripsi {{name}}?', allowText: 'Dengan mengizinkan, kamu menyatakan kantor membolehkan salinannya berada di luar kantor. Isinya disimpan di database Orbit milikmu, tidak ikut backup, dan tidak terbaca alat agent. Bisa dihentikan kapan saja.', allowYes: 'Saya punya izin, izinkan', allowed: 'Diizinkan. Item lama dilengkapi di pembacaan berikutnya.',
    stop: 'Berhenti kirim', stopTitle: 'Berhenti mengirim judul dan deskripsi {{name}}?', stopText: 'Orbit menghapus yang ada sekarang. Itemnya tetap ada.', stopped: 'Dihentikan, dan dihapus dari Orbit',
    setupTitle: 'Hubungkan Mac ke {{name}}', setupLead: 'Kamu mendapat satu perintah berisi kode sekali pakai, berlaku 10 menit. Membuatnya butuh passkey. Komputer baru menggantikan yang sebelumnya.',
    makeCode: 'Buat perintah', codeMade: 'Perintah siap', codeWaits: 'Menunggu perintah dijalankan', codeOld: 'Kode ini sudah kedaluwarsa', paired: 'Mac terhubung', arrived: 'Item sudah tiba.',
    setupRun: 'Tempel ini di Terminal Mac',
    setupStep: { one: 'Butuh Go. Sambungkan VPN kantor dulu, atau saat diminta.', two: 'Perintah ini memakai token Cloudflare Access milik Orbit Link, membuka halaman GitLab untuk token hanya-baca, dan meminta login Taiga. Semuanya langsung dites dan disimpan di Keychain, tidak pernah di Orbit.', three: 'Setelah itu berjalan sendiri, sekarang dan setiap login.' },
    setupUpdate: 'Perbarui atau perbaiki Mac yang terhubung', setupUpdateNote: 'Tanpa kode. Login dan pengaturan yang ada tetap dipakai, dites, dan hanya yang kurang yang ditanyakan.', setupOther: 'Hubungkan Mac lain, atau mulai ulang',
  },
}
export default id
