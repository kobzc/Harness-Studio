import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from './workspace/ErrorBoundary';
import { WorkspaceShell } from './workspace/WorkspaceShell';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary scope="root">
        <WorkspaceShell />
      </ErrorBoundary>
    </QueryClientProvider>
  );
}

export default App;
