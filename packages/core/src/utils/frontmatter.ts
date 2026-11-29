import YAML from 'yaml';

export function createFrontmatter(metadata: Record<string, unknown>, body: string): string {
  const trimmed = body.trim();
  return trimmed.length > 0
    ? `---\n${YAML.stringify(metadata)}---\n\n${trimmed}\n`
    : `---\n${YAML.stringify(metadata)}---\n`;
}
