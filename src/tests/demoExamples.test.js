/** WaspJS tests — packaged example datasets. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const examplesRoot = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'examples'
);

describe('example datasets', () => {
  it('have a config and an aggregation file that parse as JSON', () => {
    const slugs = readdirSync(examplesRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(slugs.length).toBeGreaterThan(0);
    for (const slug of slugs) {
      const configFile = path.join(examplesRoot, slug, 'config.json');
      expect(existsSync(configFile)).toBe(true);
      const config = JSON.parse(readFileSync(configFile, 'utf-8'));
      const aggregationFile = path.join(
        examplesRoot,
        slug,
        config.aggregation || 'aggregation.json'
      );
      expect(existsSync(aggregationFile)).toBe(true);
      expect(() => JSON.parse(readFileSync(aggregationFile, 'utf-8'))).not.toThrow();
    }
  });
});
