// Docker records stdout and stderr. Avoid printing response bodies or configuration.
try {
  const response = await fetch("http://127.0.0.1:8080/api/v1/health", {
    signal: AbortSignal.timeout(3500),
    redirect: "manual",
  });
  if (response.status !== 200) {
    console.error(`Shinka readiness HTTP ${response.status}`);
    process.exitCode = 1;
  } else {
    const body = (await response.json()) as { data?: { connected?: boolean } };
    if (body?.data?.connected !== true) {
      console.error("Shinka readiness did not confirm MongoDB connectivity");
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(
    "Shinka readiness failed:",
    error instanceof Error ? error.message : "request failed",
  );
  process.exitCode = 1;
}
