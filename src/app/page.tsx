import { BookOpen, CheckCircle2, FileText, Sparkles, Timer } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { ButtonLink } from "@/components/ui";

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-white">
      <div className="bg-[#cdff8c] px-4 py-2.5 text-center text-xs font-semibold tracking-[-0.02em] text-[#082a1c]">
        skim.it — Simulasi Ujian Kuliah dengan Ringkasan Topik &amp; Soal Acak Anti-Duplikasi
      </div>

      <Navbar />

      <main className="flex-1">
        <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
          <div className="rounded-2xl bg-[#082a1c] px-6 py-12 text-white sm:px-12 sm:py-16">
            <div className="max-w-3xl">
              <span className="inline-flex items-center rounded-full border border-white/80 px-4 py-1.5 text-xs font-semibold tracking-[-0.02em] text-white">
                Platform Belajar Mahasiswa Perguruan Tinggi
              </span>
              <h1 className="mt-6 text-4xl font-medium leading-[1.06] tracking-[-0.05em] text-white sm:text-5xl lg:text-6xl">
                Latihan Ujian dari Modul Anda, Soal Selalu Baru Setiap Sesi
              </h1>
              <p className="mt-5 text-lg leading-relaxed tracking-[-0.03em] text-white/75">
                Unggah modul kuliah, catatan, atau slide mata kuliah Anda. Dapatkan
                ringkasan cepat per topik dan simulasi ujian 50 soal pilihan ganda
                atau 5 soal esai yang selalu diacak dan tidak pernah mengulang soal
                yang sama.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <ButtonLink href="/register" variant="heroPrimary" size="lg">
                  Mulai Gratis Sekarang
                </ButtonLink>
                <ButtonLink href="/login" variant="heroOutline" size="lg">
                  Sudah Punya Akun
                </ButtonLink>
              </div>
            </div>
          </div>

          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <article className="group rounded-2xl bg-[#f4f7f9] p-6 transition-transform duration-200 hover:-translate-y-0.5">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#dde3e7] text-[#082a1c] transition-colors duration-200 group-hover:bg-[#cdff8c]">
                <FileText className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-5 text-base font-semibold tracking-[-0.03em] text-[#082a1c]">
                Multi-Format Materi
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#64707a]">
                Mendukung PDF modul kuliah, DOCX, PPTX, Markdown, dan catatan teks
                biasa di ruang kerja pribadi Anda.
              </p>
            </article>

            <article className="group rounded-2xl bg-[#f4f7f9] p-6 transition-transform duration-200 hover:-translate-y-0.5">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#dde3e7] text-[#082a1c] transition-colors duration-200 group-hover:bg-[#cdff8c]">
                <Sparkles className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-5 text-base font-semibold tracking-[-0.03em] text-[#082a1c]">
                Ringkasan Cepat Topik
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#64707a]">
                Deteksi otomatis bab atau modul dan buat ringkasan poin inti
                beserta istilah kunci yang tersimpan rapi.
              </p>
            </article>

            <article className="group rounded-2xl bg-[#f4f7f9] p-6 transition-transform duration-200 hover:-translate-y-0.5">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#dde3e7] text-[#082a1c] transition-colors duration-200 group-hover:bg-[#cdff8c]">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-5 text-base font-semibold tracking-[-0.03em] text-[#082a1c]">
                50 PG atau 5 Esai
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#64707a]">
                Atur format ujian per mata kuliah: 50 soal pilihan ganda atau 5
                soal esai dengan penilaian otomatis AI.
              </p>
            </article>

            <article className="group rounded-2xl bg-[#f4f7f9] p-6 transition-transform duration-200 hover:-translate-y-0.5">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#dde3e7] text-[#082a1c] transition-colors duration-200 group-hover:bg-[#cdff8c]">
                <Timer className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-5 text-base font-semibold tracking-[-0.03em] text-[#082a1c]">
                Acak Anti-Duplikasi
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#64707a]">
                Setiap percobaan ujian menghasilkan soal baru dengan pola konsep
                yang relevan dan pengatur waktu opsional 90 menit.
              </p>
            </article>
          </div>
        </section>
      </main>

      <footer className="mx-auto mb-6 w-full max-w-6xl px-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#082a1c] px-6 py-5 text-xs text-white/80">
          <span className="inline-flex items-center gap-2 font-semibold text-white">
            <BookOpen className="h-4 w-4 text-[#cdff8c]" aria-hidden="true" />
            skim.it
          </span>
          <span>
            Gunakan AI Bawaan skim.it atau API Key pribadi Anda (BYOK) di Pengaturan
          </span>
        </div>
      </footer>
    </div>
  );
}
