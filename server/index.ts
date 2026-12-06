import { createApp } from "./app.js";

const port = Number(process.env.PORT) || 8787;
const { app, sessions } = createApp();

const server = app.listen(port, () => {
  console.log(`shop-chat-mcp-demo listening on http://localhost:${port}`);
});

function shutdown() {
  server.close(() => void sessions.close().then(() => process.exit(0)));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
