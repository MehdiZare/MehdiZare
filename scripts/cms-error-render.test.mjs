import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

test('the CMS webpack plugin can render an error with its installed HTML parser', () => {
  const cms = createRequire(new URL('../apps/cms/package.json', import.meta.url));
  const strapi = createRequire(cms.resolve('@strapi/strapi'));
  const plugin = createRequire(strapi.resolve('html-webpack-plugin'));
  const PrettyError = plugin('pretty-error');
  const message = new PrettyError().render(new Error('CMS compilation failure'));
  assert.match(message, /CMS compilation failure/);
});
