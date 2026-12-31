import { copy } from "@/lib/copy";

export default function Home() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">{copy.id.home.title}</h1>
      <p className="mt-4 text-muted-foreground">{copy.id.home.description}</p>
      <p className="mt-2 text-muted-foreground" lang="en">
        {copy.en.home.description}
      </p>
    </main>
  );
}
