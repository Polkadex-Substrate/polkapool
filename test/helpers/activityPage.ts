import { screen } from '@testing-library/react';
import { t } from '../../src/copy/en.ts';

export async function waitForActivityPage(): Promise<void> {
  await screen.findByRole('heading', { name: t('nav.activity') });
}
