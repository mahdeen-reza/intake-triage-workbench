import { execSync } from 'node:child_process';
import { TEST_DATABASE_URL } from './testDb';

/** Recreate the test database from the committed migrations before the API suite runs. */
export default function setup(): void {
  execSync('npx prisma migrate reset --force --skip-seed --skip-generate', {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'pipe',
  });
}
