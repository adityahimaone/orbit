import type en from './office.en'

const id: typeof en = {
  office: {
    lead: 'Perusahaan tempat kamu bekerja. Hanya baca: Orbit tidak pernah mengubah apa pun di alat mereka.',
    add: 'Tambah perusahaan', addTitle: 'Tambah perusahaan', editTitle: 'Ubah perusahaan', note: 'Catatan', noteHint: 'Misalnya peranmu. Boleh kosong.',
    empty: 'Belum ada perusahaan. Tambahkan satu, lalu pasang alat kerjanya.', noPlugins: 'Belum ada yang dipasang.',
    open: 'Buka', back: 'Semua perusahaan',
    removeTitle: 'Hapus {{name}}?', removeText: 'Semua item yang pernah dikirim alatnya ikut terhapus. Tidak bisa dibatalkan.', removed: 'Perusahaan dihapus',
    plug: 'Tambah {{name}}', plugTitle: 'Plugin {{name}}', link: 'Alamat web', linkHint: 'Tujuan tombol Buka. Disimpan di databasemu, tidak pernah di kode.',
    unplugTitle: 'Lepas {{name}}?', unplugText: 'Item yang pernah dikirim ikut terhapus.', unplugged: 'Plugin dilepas', remove: 'Lepas', setup: 'Pasang konektor',
    waiting: 'Menunggu konektor', live: 'Dikirim {{age}}', stale: 'Data lama, dikirim {{age}}',
    error: { auth_failed: 'Percobaan terakhir ditolak. Cek token atau password di komputer kantor.', unreachable: 'Percobaan terakhir tidak bisa menjangkau server. Apakah komputer itu di jaringan kantor?', bad_answer: 'Percobaan terakhir mendapat jawaban yang tidak dipahami konektor.' },
    section: { story: 'Story', task: 'Task', issue: 'Issue', review: 'Perlu direview', mr: 'Merge request saya', todo: 'To-do', event: 'Aktivitas terbaru' },
    none: 'Tidak ada yang terbuka.', noTitle: 'Judul tidak dikirim', due: 'tenggat {{date}}', more_one: '{{count}} lagi', more_other: '{{count}} lagi', less: 'Ringkas',
    setupTitle: 'Hubungkan {{name}}', setupLead: 'Jalankan di komputer yang bisa menjangkau jaringan kantor. Password dan token tetap di komputer itu.',
    setupPolicy: 'Pastikan kantor mengizinkan salinan data ini berada di luar kantor sebelum menjalankannya. Judul tidak dikirim kecuali kamu nyalakan.',
    setupToken: '1. Buat token yang hanya bisa menulis item kerja:', setupEnv: '2. Simpan ini di file yang hanya bisa kamu baca (chmod 600):', setupRun: '3. Lihat dulu apa yang akan dikirim, lalu jalankan:',
    copy: 'Salin', copied: 'Disalin',
  },
}
export default id
