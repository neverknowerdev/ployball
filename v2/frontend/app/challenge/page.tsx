import { Suspense } from 'react';
import ChallengePage from './ChallengePage';

// One static page for every challenge link: the code comes from `?code=`.
export default function Page() {
    return (
        <Suspense>
            <ChallengePage />
        </Suspense>
    );
}
