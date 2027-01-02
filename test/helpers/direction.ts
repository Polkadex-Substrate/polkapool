// The arrow between the two panels of the Other Networks card switches the direction (#540).
import { screen } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

const name = /^Send the other way: /;
export const directionButton = (): HTMLButtonElement => screen.getByRole('button', { name });
export const findDirection = (): Promise<HTMLButtonElement> => screen.findByRole('button', { name });
export const currentDirection = (): string | null => document.querySelector('.move-panels')!.getAttribute('data-direction');

/** Asks for a direction the way a person does: press the arrow only when the card shows the other one. It must then show `next`. */
export async function pickDirection(user: ReturnType<typeof userEvent.setup>, next: string): Promise<void> {
  const button = screen.queryByRole('button', { name }) ?? await findDirection();
  if (currentDirection() !== next) await user.click(button);
  if (currentDirection() !== next) throw new Error('The card did not switch to ' + next);
}
