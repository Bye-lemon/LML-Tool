export function colorForEnvProject(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return `var(--chart-${(hash % 8) + 1})`;
}

export function isVarSecret(varName: string, secretVars?: string[]): boolean {
  if (secretVars !== undefined) {
    return secretVars.some((name) => name.toUpperCase() === varName.toUpperCase());
  }
  return isSecretEnvVar(varName);
}

export function suggestSecretVars(vars: string[]): string[] {
  return vars.filter((v) => v.trim()).filter(isSecretEnvVar);
}

export function isSecretEnvVar(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    upper.includes("SECRET") ||
    upper.includes("PASSWORD") ||
    upper.includes("TOKEN") ||
    upper.endsWith("_KEY") ||
    upper.includes("API_KEY")
  );
}

export function newProfileId(prefix: string, existing: string[]): string {
  let n = 0;
  while (existing.includes(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

export function newProjectId(existing: string[]): string {
  return newProfileId("project_", existing);
}
