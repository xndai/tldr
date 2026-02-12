export const uploadPdfToGemini = async (
  buffer: Buffer,
  filename: string,
): Promise<string> => {
  const geminiApiKey = process.env.GEMINI_API_KEY;
  if (!geminiApiKey) {
    throw new Error("Missing GEMINI_API_KEY");
  }
  const url = `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${geminiApiKey}`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/pdf",
      "X-Goog-Upload-Protocol": "raw",
      "X-Goog-Upload-File-Name": filename,
    },
    body: new Uint8Array(buffer),
  });
  if (!response.ok) {
    const message = await response.text().catch(() => "");
    throw new Error(`Gemini upload error ${response.status}: ${message}`);
  }
  const data = (await response.json()) as {
    file?: { name?: string };
    name?: string;
  };
  const name = data.file?.name || data.name || "";
  const fileId = name.startsWith("files/") ? name.slice("files/".length) : name;
  if (!fileId) {
    throw new Error("Gemini upload missing file id");
  }
  return fileId;
};
