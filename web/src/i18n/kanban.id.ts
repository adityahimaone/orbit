import type en from './kanban.en'

export default {
  kanban: {
    lead: 'Board milikmu sendiri. Orbit menyimpan kartunya, tapi belum menjalankannya.',
    board: 'Board', newBoard: 'Board baru', editBoard: 'Pengaturan board', emoji: 'Emoji (opsional)', firstBoard: 'Belum ada board. Buat satu untuk mulai.',
    archived: 'Diarsipkan', archive: 'Arsipkan', unarchive: 'Kembalikan', archivedNote: 'Board ini diarsipkan. Kembalikan lewat pengaturan board untuk menambah kartu.',
    deleteBoard: 'Hapus board', deleteBoardTitle: 'Hapus {{name}}?', deleteBoardText_one: '{{count}} kartu di dalamnya ikut terhapus dan tidak bisa dikembalikan. Arsipkan kalau mau tetap disimpan.', deleteBoardText_other: '{{count}} kartu di dalamnya ikut terhapus dan tidak bisa dikembalikan. Arsipkan kalau mau tetap disimpan.', boardDeleted: 'Board dihapus.',
    agents: 'Agent boleh', access: { write: 'Baca dan ubah', read: 'Hanya baca', none: 'Tidak melihatnya' },
    imported: 'Impor', import: { open: 'Impor', title: 'Impor dari Switchyard Studio', lead: 'Menyalin board sekali, beserta kartu dan komentarnya. Alamat dan token tidak disimpan. Kalau dijalankan lagi, hanya yang belum ada yang ditambahkan.', url: 'Alamat Studio (https)', token: 'Token API dengan scope read', look: 'Tampilkan board', read: 'Board sudah dibaca.', cards_one: '{{count}} kartu', cards_other: '{{count}} kartu', here_one: '{{count}} sudah ada di sini', here_other: '{{count}} sudah ada di sini', none: 'Tidak ada board untuk disalin.', office: 'Tidak disalin karena kerjaan kantor: {{boards}} board dan {{cards}} kartu.', back: 'Kembali', go: 'Impor', step: 'Menyalin {{name}}…', done: 'Impor selesai.' },
    columns: 'Kolom', status: { backlog: 'Backlog', todo: 'To do', blocked: 'Tertahan', in_progress: 'Dikerjakan', waiting_input: 'Menunggu jawaban', review: 'Review', done: 'Selesai', failed: 'Gagal' },
    find: 'Cari kartu', findHint: 'Judul atau label', label: 'Label', anyLabel: 'Semua label', priority: 'Prioritas', anyPriority: 'Semua prioritas',
    level: { p0: 'Tidak ada', p1: 'Rendah', p2: 'Sedang', p3: 'Tinggi' }, mark: { p1: 'Prioritas rendah', p2: 'Prioritas sedang', p3: 'Prioritas tinggi' }, more_one: 'Tampilkan {{count}} lagi', more_other: 'Tampilkan {{count}} lagi',
    newCard: 'Kartu baru', editCard: 'Ubah kartu', addTo: 'Tambah kartu ke {{column}}', quick: 'Judul kartu baru', added: 'Kartu ditambahkan.', column: 'Kolom',
    title: 'Judul', prompt: 'Tugas', promptHint: 'Apa yang harus dikerjakan', acceptance: 'Selesai kalau', acceptanceHint: 'Tanda bahwa tugasnya beres',
    mode: 'Cara pindah', modes: { tracker: 'Bebas', managed: 'Bertahap' }, modeNote: { tracker: 'Bisa kamu taruh di kolom mana saja.', managed: 'Mengikuti tahap kerja harness, misalnya To do, Dikerjakan, Review, Selesai. Harness baru bisa jalan di versi berikutnya, jadi untuk sekarang kamu yang memindahkan.' },
    due: 'Tenggat (opsional)', dueOn: 'Tenggat {{date}}', labels: 'Label, pisahkan dengan koma',
    moved: 'Dipindah ke {{column}}.', heldBack: 'Kartu ini butuh kartu lain yang belum selesai, jadi masuk Tertahan.', moveTo: 'Pindah ke',
    needs: 'Butuh', needsNone: 'Tidak butuh kartu lain.', addNeed: 'Tambah kartu yang dibutuhkan', remove: 'Lepas', subtasks: 'Subtask', addSubtask: 'Subtask baru', partOf: 'Bagian dari {{title}}',
    comments: 'Komentar', comment: 'Komentar', commentHint: 'Tulis komentar', send: 'Tambah komentar', commented: 'Komentar ditambahkan.', commentCount_one: '{{count}} komentar', commentCount_other: '{{count}} komentar', subtaskCount: '{{done}} dari {{total}} subtask selesai', needCount_one: 'Menunggu {{count}} kartu', needCount_other: 'Menunggu {{count}} kartu',
    history: 'Riwayat', you: 'Kamu', orbit: 'Orbit',
    event: { created: 'Dibuat di {{to}}', moved: '{{from}} ke {{to}}', edited: 'Mengubah {{fields}}', need_added: 'Sekarang butuh {{title}}', need_removed: 'Tidak lagi butuh {{title}}' },
    field: { title: 'judul', prompt: 'tugas', acceptance: 'syarat selesai', mode: 'cara pindah', priority: 'prioritas', due: 'tenggat', labels: 'label' },
    deleteTitle: 'Hapus kartu ini?', deleteText: '{{title}} dan komentarnya tidak bisa dikembalikan. Subtask-nya tetap ada.', deleted: 'Kartu dihapus.',
  },
  errors: {
    studio_unreachable: 'Studio tidak menjawab. Alamatnya harus bisa diakses dari internet lewat https, tanpa halaman login di depannya.', studio_token: 'Studio menolak token ini.', studio_unclear: 'Jawaban Studio tidak dimengerti Orbit.', studio_too_large: 'Board ini terlalu besar untuk disalin.',
    too_many_boards: 'Paling banyak 30 board.', too_many_cards: 'Satu board paling banyak berisi 2.000 kartu.', board_archived: 'Board ini diarsipkan.', card_changed: 'Kartu ini baru saja berubah. Lihat lagi dulu.',
    move_not_allowed: 'Kartu ini tidak bisa langsung ke kolom itu.', card_cycle: 'Kartu-kartu ini akan saling menunggu.',
  },
} satisfies typeof en
