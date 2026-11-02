import { Suspense } from 'react';
import LobbyPage from './LobbyPage';

// One static page for every lobby link: the code comes from `?code=`.
export default function Page() {
    return (
        <Suspense>
            <LobbyPage />
        </Suspense>
    );
}
