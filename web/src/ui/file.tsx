import { FileInput, FileInputTrigger } from '@ui-sdk/react/file-input'

/** A button that opens the file chooser. The choice is handed on and not kept. */
export function FilePick({ label, disabled, onPick }: { label: string; disabled?: boolean; onPick: (file: File) => void }) {
  return (
    <FileInput value={[]} disabled={disabled} onValueChange={(files) => { const f = files[0]; if (f instanceof File) onPick(f) }}>
      <FileInputTrigger className="btn small">{label}</FileInputTrigger>
    </FileInput>
  )
}
