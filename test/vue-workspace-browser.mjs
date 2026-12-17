// Same Chromium + Kernel conformance suite for both entry points. An optional
// server.mjs argument exercises the installed create-agent project unchanged.
process.env.AGENT_FRAMEWORK = "vue";
process.env.AGENT_TEMPLATE = "workspace";
await import("./workspace-browser.mjs");
