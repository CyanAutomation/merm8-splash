import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const workflow = readFileSync(
  join(process.cwd(), '.github', 'workflows', 'update-workflow-tools.yml'),
  'utf8',
)

it('formats the no-change base SHA without a ShellCheck command substitution warning', () => {
  expect(workflow).toMatch(/printf 'Validated base SHA: %s\\n\\n' "\\\x60\$BASE_SHA\\\x60"/)
  expect(workflow).not.toMatch(/printf\s+'[^']*[\x60]/)
})
