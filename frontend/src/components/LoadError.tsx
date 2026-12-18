export default function LoadError({ name, retry }: { name: string; retry: () => void }) {
  return <div role="alert" className="flex items-center gap-3 text-sm text-red-600">
    No se ha podido cargar {name}.
    <button className="font-medium text-blue-600 underline" type="button" onClick={retry}>Reintentar</button>
  </div>
}
