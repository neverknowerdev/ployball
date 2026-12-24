import { Suspense } from 'react';
import PracticeMatch from './PracticeMatch';

// A 20-turn match against a bot, played in the browser. No sign-in needed.
export default function Page() {
    return (
        <Suspense>
            <PracticeMatch />
        </Suspense>
    );
}
