import { HealthLink } from '@/components/health-link';
import { getPublicEnv } from '@/lib/env';

export default function HomePage() {
  // Foundation builds/CI use local placeholder public URLs; production URL policy stays
  // the default in getPublicEnv for real deployments and future server code.
  const publicEnv = getPublicEnv(process.env, { production: false });
  const apiHealthUrl = new URL('/healthz', publicEnv.NEXT_PUBLIC_API_BASE_URL).toString();

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col justify-center gap-8 px-6 py-16">
      <header className="space-y-4">
        <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
          Web shell
        </p>
        <h1 className="font-heading text-4xl font-semibold tracking-tight sm:text-5xl">
          WidgetForge
        </h1>
        <p className="text-lg text-muted-foreground">Open-source website widget builder.</p>
      </header>

      <div className="space-y-3 text-base leading-7 text-muted-foreground">
        <p>The dashboard, editor, and publishing features are not built yet.</p>
        <p>
          This minimal page verifies the Next.js app, Tailwind styles, and a working link to the API
          health endpoint.
        </p>
      </div>

      <div>
        <HealthLink href={apiHealthUrl} />
      </div>
    </main>
  );
}
