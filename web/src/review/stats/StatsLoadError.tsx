export function StatsLoadError({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <>
      <p className="form-error" role="alert">{message}</p>
      {retry && <button type="button" className="button-quiet" onClick={retry}>Try again</button>}
    </>
  );
}
