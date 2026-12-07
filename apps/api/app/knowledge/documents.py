import io
import math
import re
from dataclasses import dataclass
from typing import List, Optional

from pypdf import PdfReader


@dataclass
class ExtractedSection:
    text: str
    page_number: Optional[int] = None
    section_title: Optional[str] = None


@dataclass
class DocumentChunk:
    content: str
    chunk_index: int
    token_count: int
    page_number: Optional[int]
    section_title: Optional[str]


def extract_sections(data: bytes, filename: str, mime_type: str) -> List[ExtractedSection]:
    extension = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if extension == "pdf" or mime_type == "application/pdf":
        try:
            reader = PdfReader(io.BytesIO(data))
            sections = [ExtractedSection((page.extract_text() or "").strip(), page_number=index + 1) for index, page in enumerate(reader.pages)]
        except Exception as exc:
            raise ValueError("The PDF could not be read. It may be damaged or encrypted.") from exc
        sections = [section for section in sections if section.text]
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValueError("Text and Markdown files must use UTF-8 encoding.") from exc
        text = text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
        if extension in {"md", "markdown"} or mime_type in {"text/markdown", "text/x-markdown"}:
            sections = []
            title = None
            buffer: List[str] = []
            for line in text.splitlines():
                heading = re.match(r"^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$", line)
                if heading and buffer:
                    sections.append(ExtractedSection("\n".join(buffer).strip(), section_title=title))
                    buffer = []
                if heading:
                    title = heading.group(1).strip()
                buffer.append(line)
            if buffer:
                sections.append(ExtractedSection("\n".join(buffer).strip(), section_title=title))
        else:
            sections = [ExtractedSection(text.strip())]
    if not sections or not any(section.text.strip() for section in sections):
        raise ValueError("No readable text was found in this document.")
    return sections


def estimate_tokens(text: str) -> int:
    # Documented conservative approximation for English prose: four characters
    # per token. It is metadata/packing guidance, not billing-grade tokenization.
    return max(1, math.ceil(len(text) / 4))


def chunk_sections(sections: List[ExtractedSection], max_tokens: int = 800, overlap_tokens: int = 120) -> List[DocumentChunk]:
    if max_tokens < 1 or overlap_tokens < 0 or overlap_tokens >= max_tokens:
        raise ValueError("Chunk size must be positive and overlap must be smaller than chunk size.")
    limit, overlap = max_tokens * 4, overlap_tokens * 4
    chunks: List[DocumentChunk] = []
    for section in sections:
        heading = (section.section_title or "").strip()
        text = re.sub(r"[ \t]+", " ", section.text).strip()
        if not text:
            continue
        pieces = re.split(r"\n\s*\n", text)
        current = ""
        for piece in pieces:
            piece = piece.strip()
            if not piece:
                continue
            if len(piece) > limit:
                if current:
                    chunks.append(DocumentChunk(current, len(chunks), estimate_tokens(current), section.page_number, heading or None))
                    current = ""
                start = 0
                while start < len(piece):
                    fragment = piece[start:start + limit].strip()
                    if fragment:
                        chunks.append(DocumentChunk(fragment, len(chunks), estimate_tokens(fragment), section.page_number, heading or None))
                    start += max(1, limit - overlap)
                continue
            candidate = f"{current}\n\n{piece}" if current else piece
            if len(candidate) > limit:
                chunks.append(DocumentChunk(current, len(chunks), estimate_tokens(current), section.page_number, heading or None))
                tail = current[-overlap:].strip() if overlap else ""
                if tail and len(tail) + len(piece) + 2 > limit:
                    start = 0
                    while start < len(piece):
                        fragment = piece[start:start + limit].strip()
                        if fragment:
                            chunks.append(DocumentChunk(fragment, len(chunks), estimate_tokens(fragment), section.page_number, heading or None))
                        start += max(1, limit - overlap)
                    current = ""
                else:
                    current = f"{tail}\n\n{piece}" if tail else piece
            else:
                current = candidate
        if current.strip():
            chunks.append(DocumentChunk(current.strip(), len(chunks), estimate_tokens(current), section.page_number, heading or None))
    return chunks
