import { pathToFileURL } from "node:url";

try {
  const { MiniMaxSDK } = await import(pathToFileURL(process.argv[2]).href);
  const sdk = new MiniMaxSDK({});
  const result = await sdk.requestJson({
    url: `${sdk.config.baseUrl.replace(/\/$/, "")}/v1/models`,
    method: "GET",
  });
  if (!Array.isArray(result?.data)) throw new Error("Invalid model catalog");
  const models = [
    ...new Set(
      result.data
        .map((model) => model?.id)
        .filter(
          (id) => typeof id === "string" && id.length > 0 && id.length <= 128 && !/\s/.test(id) && !id.startsWith("-"),
        ),
    ),
  ];
  const preferred = models.includes(sdk.config.defaultTextModel) ? sdk.config.defaultTextModel : models[0];
  process.stdout.write(JSON.stringify({ models, defaultModel: preferred ?? null }));
} catch (error) {
  // Provider errors can contain credentials; only forward the exit category.
  process.exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : 1;
}
