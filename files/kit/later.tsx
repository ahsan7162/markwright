// A part of an editor that is read when it is first needed. The plugin can be updated while a file is open, and then
// that part is gone: say so, and leave the document as it is.
import { lazy, useEffect, type ComponentType } from "react";
import { toast } from "sonner";

function Gone({ onClose }: { onClose?(): void }) {
  useEffect(() => {
    toast("Markwright was updated. Reload bb to use this.");
    onClose?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

export const later = <P,>(load: () => Promise<ComponentType<P>>) => lazy(() => load().then((part) => ({ default: part }), () => ({ default: Gone as unknown as ComponentType<P> })));
