import type { Copy } from "./types";

const id: Copy = {
  home: {
    title: "housekeepers",
    description: "Lihat apa yang memenuhi database Anda, lalu putuskan apa yang perlu dibereskan.",
  },
  errors: {
    VALIDATION_FAILED: "Permintaan tidak valid.",
    HOST_NOT_ALLOWED: "Host ini tidak diizinkan membuka aplikasi.",
    NOT_FOUND: "Yang dicari tidak ditemukan.",
    METHOD_NOT_ALLOWED: "Metode ini tidak didukung.",
    INTERNAL: "Terjadi kesalahan di aplikasi.",
  },
  connectionErrors: {
    AUTH_FAILED: {
      cause: "Password atau user ditolak oleh database.",
      fix: "Periksa user dan password di file .env, lalu jalankan snapshot lagi.",
    },
    UNREACHABLE: {
      cause: "Database tidak bisa dihubungi.",
      fix: "Pastikan host, port, dan jaringan benar, lalu jalankan snapshot lagi.",
    },
    DATABASE_NOT_FOUND: {
      cause: "Database yang dituju tidak ada.",
      fix: "Periksa nama database di URL koneksi, lalu jalankan snapshot lagi.",
    },
    PERMISSION_DENIED: {
      cause: "User ini tidak punya izin yang cukup untuk membaca metadata.",
      fix: "Pakai user read-only sesuai panduan di skill data-housekeeping.",
    },
    TIMEOUT: {
      cause: "Database tidak menjawab dalam batas waktu.",
      fix: "Periksa jaringan atau beban database, lalu jalankan snapshot lagi.",
    },
    UNSUPPORTED_VERSION: {
      cause: "Versi database ini belum didukung.",
      fix: "Pakai PostgreSQL 14 atau lebih baru.",
    },
    UNKNOWN: {
      cause: "Koneksi gagal karena sebab yang tidak dikenal.",
      fix: "Periksa konfigurasi koneksi, lalu jalankan snapshot lagi.",
    },
  },
  common: {
    unavailable: "tidak tersedia",
    loading: "Memuat…",
    retry: "Coba lagi",
  },
  nav: {
    map: "Peta",
    list: "Daftar",
    connection: "Koneksi",
    language: "Bahasa",
    idButton: "ID",
    enButton: "EN",
    help: "Bantuan",
    close: "Tutup",
    dataLabel: "Data {age}",
    dataFailed: "Data {age} · gagal memperbarui",
    firstSnapshot: "Mengambil data pertama dari {name}…",
    oneSnapshotNote: "Keaktifan mulai terbaca setelah snapshot berikutnya",
    emptyTables: "Belum ada table yang bisa dilihat user ini",
    noConnection: "Belum ada koneksi yang diatur.",
    configErrorTitle: "Konfigurasi salah",
    configIssue: "{key} (baris {line}): {message}",
  },
  status: {
    active: { symbol: "●", label: "aktif" },
    rare: { symbol: "◐", label: "jarang" },
    noReads: { symbol: "○", label: "tidak terlihat dipakai" },
    notEnoughData: { symbol: "?", label: "belum cukup data" },
    growingFast: "tumbuh cepat",
  },
  summary: {
    usedOfCapacity: "{used} dari {capacity} terpakai ({percent}%)",
    usedOnly: "{used} terpakai",
    capacityUnknown: "kapasitas belum diisi",
    fillCapacity: "Cara mengisi",
    overCapacity: "{excess} di atas kapasitas yang diisi. Periksa nilai capacity.",
    databaseUnknown: "Ukuran database tidak tersedia",
    fillCapacityTitle: "Mengisi kapasitas",
    fillCapacityHelp:
      "Tambahkan capacity: 500GB di housekeepers.yaml untuk koneksi ini, atau isi node_exporter bila kapasitas disk dibaca otomatis. Simpan file lalu jalankan snapshot berikutnya.",
  },
  map: {
    allSchemas: "Semua schema",
    other: "+{n} lain",
    system: "sistem dan lainnya",
    outside: "di luar database ini",
    free: "kosong",
    mapRegion: "Peta storage",
    schemaLabel: "Schema",
  },
  detail: {
    back: "< Kembali",
    hint: "Klik kotak untuk melihat detail table.",
    copyName: "Salin nama",
    copied: "Nama disalin",
    copyFailed: "Clipboard tidak tersedia. Salin nama dari kotak ini:",
    size: "Ukuran",
    dataIndex: "data {data} · index {index}",
    rows: "Baris",
    rowApprox: "± {n}",
    rowUnits: {
      thousand: "ribu",
      million: "juta",
      billion: "miliar",
      trillion: "triliun",
    },
    sourcesButton: "Sumber angka",
    sourcesTitle: "Sumber angka",
    snapshotTime: "Waktu snapshot",
    statsReset: "Reset statistik",
    neverReset: "tidak diketahui",
    warnings: "Peringatan sumber",
    replicaWarning:
      "Database ini adalah replica. Statistik baca hanya mencatat pembacaan di replica ini, jadi pembacaan di server utama tidak terlihat.",
    views: "View",
    viewsList: "pg_class, pg_namespace, pg_table_size, pg_indexes_size, pg_stat_user_tables, pg_database_size, pg_stat_database",
    columns: "Kolom",
    columnsList: "relname, relkind, reltuples, seq_scan, idx_scan, n_tup_ins, n_tup_upd, n_tup_del",
    caveats: "Yang bisa membuat angka meleset",
    caveatReads:
      "Penghitung baca mencakup semua scan: aplikasi, pg_dump, pemeriksaan FK, dan UPDATE yang mencari barisnya.",
    caveatRows:
      "Perkiraan baris berasal dari statistik database dan bisa meleset; table yang belum di-analyze tidak punya perkiraan.",
    caveatSize:
      "Ukuran berasal dari ukuran table dan index di metadata database, bukan pembacaan isi table.",
  },
  list: {
    searchPlaceholder: "Cari…",
    tableHeader: "TABEL",
    sizeHeader: "UKURAN",
    statusHeader: "STATUS",
    showing: "Menampilkan {shown} dari {total} · klik baris untuk membuka panel detail yang sama",
    noMatches: "Tidak ada table yang cocok.",
    sortByTable: "Urutkan menurut nama",
    sortBySize: "Urutkan menurut ukuran",
    sortAscending: "naik",
    sortDescending: "turun",
    schemaFilter: "Tersaring ke schema {schema}",
  },
  time: {
    justNow: "baru saja",
    minutesAgo: "{n} menit lalu",
    hoursAgo: "{n} jam lalu",
    daysAgo: "{n} hari lalu",
  },
  help: {
    title: "Sumber angka",
    general:
      "Aplikasi hanya membaca metadata: ukuran table dan index dari katalog database, perkiraan baris dari statistik, dan kapasitas dari capacity atau node_exporter. Isi table tidak pernah dibaca.",
  },
};

export default id;
