// This fallback page is served when SSR fails catastrophically — hard enough
// that TanStack Router's own <ErrorComponent> (which logs to the browser
// console) never gets a chance to mount. Without the inline script below, the
// real error was only ever visible in the server terminal; anyone looking at
// the browser devtools saw nothing at all.
function errorToConsolePayload(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) return { message: error.message, stack: error.stack };
  if (error instanceof Response) return { message: `Response ${error.status}${error.url ? ` at ${error.url}` : ""}` };
  return { message: String(error) };
}

export function renderErrorPage(error?: unknown): string {
  const payload = error === undefined ? null : errorToConsolePayload(error);
  // JSON.stringify can emit "</script>", which would terminate the tag early —
  // escape it so the payload can't break out of the inline script.
  const payloadJson = payload ? JSON.stringify(payload).replace(/</g, "\\u003c") : "null";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>This page didn't load</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body { font: 15px/1.5 system-ui, -apple-system, sans-serif; background: #fafafa; color: #111; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
      .card { max-width: 28rem; width: 100%; text-align: center; padding: 2rem; }
      h1 { font-size: 1.25rem; margin: 0 0 0.5rem; }
      p { color: #4b5563; margin: 0 0 1.5rem; }
      .actions { display: flex; gap: 0.5rem; justify-content: center; flex-wrap: wrap; }
      a, button { padding: 0.5rem 1rem; border-radius: 0.375rem; font: inherit; cursor: pointer; text-decoration: none; border: 1px solid transparent; }
      .primary { background: #111; color: #fff; }
      .secondary { background: #fff; color: #111; border-color: #d1d5db; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>This page didn't load</h1>
      <p>Something went wrong on our end. You can try refreshing or head back home.</p>
      <div class="actions">
        <button class="primary" onclick="location.reload()">Try again</button>
        <a class="secondary" href="/">Go home</a>
      </div>
    </div>
    <script>
      (function () {
        var payload = ${payloadJson};
        if (payload) {
          console.error("[SSR fatal]", payload.message, payload.stack || "(no stack captured)");
        } else {
          console.error("[SSR fatal] page failed to render; no error details were captured server-side.");
        }
      })();
    </script>
  </body>
</html>`;
}
