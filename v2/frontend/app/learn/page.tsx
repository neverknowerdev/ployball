import { Suspense } from 'react';
import LessonPlayer from './LessonPlayer';

// The lessons: `?lesson=1` to `?lesson=6`. No sign-in needed.
export default function Page() {
    return (
        <Suspense>
            <LessonPlayer />
        </Suspense>
    );
}
