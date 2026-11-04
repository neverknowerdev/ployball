"use client";

import { KeyIcon, LinkButton, PrimaryButton, Sheet } from "./ui";

/** D: offered once, right after a new email account is created. */
export function PasskeyNudge({ onAdd, onSkip, overlay }: { onAdd?: () => void; onSkip?: () => void; overlay?: string }) {
  return (
    <Sheet title="Sign in faster next time" overlay={overlay}>
      <div className="flex flex-col items-center text-center gap-3">
        <span className="w-14 h-14 rounded-full bg-green-100 text-green-700 flex items-center justify-center"><KeyIcon className="w-7 h-7" /></span>
        <p className="text-sm text-gray-600">Add a passkey and skip the password. It also keeps you in if you forget it.</p>
        <PrimaryButton onClick={onAdd}>Add a passkey</PrimaryButton>
        <LinkButton onClick={onSkip}>Not now</LinkButton>
      </div>
    </Sheet>
  );
}
