// Minimal Sluice gateway stub for e2e runs.
//   SLUICE_STUB_PORT=4010 node e2e/fixtures/sluice-stub.mjs
// Then start the app with SLUICE_GATEWAY_URL=http://localhost:4010 SLUICE_API_KEY=test.
import { createServer } from 'node:http';

const port = Number(process.env.SLUICE_STUB_PORT ?? 4010);
export const STUB_SUGGESTION = 'A tighter, clearer version of your draft.';

const server = createServer((request, response) => {
  if (request.method === 'GET' && request.url === '/health') {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ status: 'ok' }));
    return;
  }
  if (request.method === 'POST' && request.url === '/v1/responses') {
    // Drain the body so the client sees a clean response.
    request.resume();
    request.on('end', () => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ output_text: STUB_SUGGESTION }));
    });
    return;
  }
  response.writeHead(404);
  response.end();
});

server.listen(port, () => {
  console.log(`Sluice stub listening on http://localhost:${port}`);
});
