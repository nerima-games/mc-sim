import { describe, expect, it } from 'vitest'
import { checksFromReport } from '../scripts/suite-count'

describe('checksFromReport', () => {
  it('counts passing unit tests and files while excluding E2E results', () => {
    const checks = checksFromReport({
      testResults: [
        {
          name: '/repo/test/first.test.ts',
          assertionResults: [{ status: 'passed' }, { status: 'failed' }],
        },
        {
          name: 'C:\\repo\\test\\second.test.ts',
          assertionResults: [{ status: 'passed' }],
        },
        {
          name: '/repo/test/e2e/smoke.test.ts',
          assertionResults: [{ status: 'passed' }],
        },
      ],
    }, '2026-12-13T00:00:00.000Z')

    expect(checks).toMatchObject([
      { id: 'ci/count/tests/mc-sim', group: 'ci', verdict: 'pass', value: 2, unit: 'tests' },
      { id: 'ci/count/files/mc-sim', group: 'ci', verdict: 'pass', value: 2, unit: 'files' },
    ])
  })

  it('returns no checks when a unit file has no tests or no test passes', () => {
    expect(checksFromReport({
      testResults: [{ name: '/repo/test/empty.test.ts', assertionResults: [] }],
    }, '2026-12-13T00:00:00.000Z')).toEqual([])

    expect(checksFromReport({
      testResults: [{ name: '/repo/test/failing.test.ts', assertionResults: [{ status: 'failed' }] }],
    }, '2026-12-13T00:00:00.000Z')).toEqual([])
  })

  it('returns no checks when the report contains only E2E files', () => {
    expect(checksFromReport({
      testResults: [{ name: '/repo/test/e2e/smoke.test.ts', assertionResults: [{ status: 'passed' }] }],
    }, '2026-12-13T00:00:00.000Z')).toEqual([])
  })
})
