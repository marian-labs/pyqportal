import os
import tempfile
import requests
from google.genai import types

from extensions import genai_client


def analyze_with_gemini(pdf_url, subject_name, local_path=None):
    if genai_client is None:
        raise RuntimeError("Gemini AI service is not configured.")

    tmp_path = None
    upload_path = local_path
    uploaded = None

    if not upload_path or not os.path.isfile(upload_path):
        r = requests.get(pdf_url, timeout=15)
        r.raise_for_status()
        if len(r.content) > 25 * 1024 * 1024:
            raise ValueError("Remote PDF exceeds maximum allowed size.")
        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
            tmp.write(r.content)
            tmp_path = tmp.name
        upload_path = tmp_path

    prompt = f"""You are an exam preparation assistant for {subject_name}.
Analyze this previous year question paper and predict the most likely questions for the next exam.
Respond with:
1. Top 10 predicted questions (numbered)
2. Key topics to focus on (bullet points)
3. Question pattern observations (2-3 lines)"""

    try:
        with open(upload_path, "rb") as f:
            uploaded = genai_client.files.upload(
                file=f,
                config=types.UploadFileConfig(mime_type="application/pdf"),
            )

        response = genai_client.models.generate_content(
            model="gemini-2.5-flash",
            contents=[uploaded, prompt],
        )

        text = getattr(response, "text", None)
        if not text or not str(text).strip():
            raise RuntimeError("AI service returned an empty analysis.")

        return text
    finally:
        if uploaded is not None:
            try:
                genai_client.files.delete(name=uploaded.name)
            except Exception:
                pass
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)
