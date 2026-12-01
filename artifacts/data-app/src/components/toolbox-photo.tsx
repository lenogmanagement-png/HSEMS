import { useState, type CSSProperties } from "react";
import { toolboxPhotoUrl, type ToolboxPhoto as Photo } from "@/lib/toolbox-api";

/** Shared by the evidence panel and its printed/PDF report. */
export function ToolboxPhoto({ photo, className, style }: {
  photo: Photo;
  className?: string;
  style?: CSSProperties;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return (
    <div role="status" className={className} style={{ ...style, padding: 8, fontSize: 12, overflow: "auto" }}>
      Photograph unavailable. The original file may be missing or you may need to sign in again.
      <br />{photo.originalName}
    </div>
  );
  return <img src={toolboxPhotoUrl(photo.id)} alt={photo.originalName}
    className={className} style={style} onError={() => setFailed(true)} />;
}
