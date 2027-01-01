// What is different when the gateway shows these pages itself: no Orbit and no passkey.
export const en = {
  gateway: {
    note: 'From the ledger of this gateway. Cost is worked out from the prices in your settings, not from your bill.',
    endpoint: { note: 'The address for your tools. Each tool uses its own agent key.' },
    add: {
      note: 'A key is encrypted in this browser for the gateway, which keeps only the encrypted form.',
      sealed: 'The key can not be read back. To change it, add a new one and remove the old one.',
      removeKeyText: 'The gateway stops using the key.', removeProviderText: 'Its keys go, and so do the combo steps that use it.',
    },
    cards: { fromOrbit: 'Added on this page or from Orbit.' },
    combo: { removeText: 'Tools that ask for this name stop working.' },
    edit: {
      sign: 'Save', sent: 'Saved.', applied: 'The last change is in effect.', revokeText: 'The tool that uses it stops working once you save.',
      toMake: 'Save to create: {{list}}.',
    },
  },
}
export const id: typeof en = {
  gateway: {
    note: 'Dari catatan gateway ini. Biaya dihitung dari harga di setting kamu, bukan dari tagihan.',
    endpoint: { note: 'Alamat untuk tool kamu. Tiap tool pakai agent key sendiri.' },
    add: {
      note: 'Key dienkripsi di browser ini untuk gateway, yang hanya menyimpan bentuk terenkripsinya.',
      sealed: 'Key tidak bisa dibaca lagi. Untuk menggantinya, tambah yang baru lalu hapus yang lama.',
      removeKeyText: 'Gateway berhenti memakai key ini.', removeProviderText: 'Semua key-nya dihapus, begitu juga step combo yang memakainya.',
    },
    cards: { fromOrbit: 'Ditambahkan dari halaman ini atau dari Orbit.' },
    combo: { removeText: 'Tool yang meminta nama ini berhenti jalan.' },
    edit: {
      sign: 'Simpan', sent: 'Tersimpan.', applied: 'Perubahan terakhir sudah berlaku.', revokeText: 'Tool yang memakainya berhenti jalan setelah kamu simpan.',
      toMake: 'Simpan untuk membuat: {{list}}.',
    },
  },
}
/** Words only this page has. */
export const own = {
  en: { title: 'Gateway login', lead: 'Run "orbit-gateway ui on" on the machine of the gateway and paste the token it prints.', token: 'Login token', open: 'Open', wrong: 'That token is not right, or there were too many tries. Wait a minute.', out: 'Log out', language: 'Language', theme: 'Theme', light: 'Light', dark: 'Dark', menu: 'Gateway pages' },
  id: { title: 'Masuk gateway', lead: 'Jalankan "orbit-gateway ui on" di mesin gateway, lalu tempel token yang muncul.', token: 'Token masuk', open: 'Buka', wrong: 'Token salah, atau terlalu sering mencoba. Tunggu satu menit.', out: 'Keluar', language: 'Bahasa', theme: 'Tema', light: 'Terang', dark: 'Gelap', menu: 'Halaman gateway' },
}
