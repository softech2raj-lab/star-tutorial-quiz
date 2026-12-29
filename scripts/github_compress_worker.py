import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload, MediaIoBaseDownload

SPREADSHEET_ID = os.environ.get("VIDEO_SHEET_ID", "").strip()
SHEET_TAB_NAME = "VideoQueue"
ROOT_FOLDER_ID = os.environ.get("VIDEO_QUEUE_FOLDER_ID", "1h6Zi9GpPSa4wFe4W3F0xID4O8BXRqIKJ").strip()
COMPRESSED_FOLDER_NAME = "Compressed"

CLIENT_ID = os.environ.get("GOOGLE_OAUTH_CLIENT_ID", "").strip()
CLIENT_SECRET = os.environ.get("GOOGLE_OAUTH_CLIENT_SECRET", "").strip()
REFRESH_TOKEN = os.environ.get("GOOGLE_OAUTH_REFRESH_TOKEN", "").strip()

DELETE_ORIGINAL_PERMANENTLY = os.environ.get("DELETE_ORIGINAL_PERMANENTLY", "false").strip().lower() == "true"
MAX_VIDEOS_PER_RUN = max(1, int(os.environ.get("MAX_VIDEOS_PER_RUN", "3") or "3"))

SCOPES = [
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/spreadsheets",
]

# VideoQueue 1-based columns (matches Code.gs VIDEO_QUEUE_HEADERS)
COL_DRIVE_FILE_ID = 14      # N
COL_DRIVE_LINK = 15         # O
COL_OVERALL_STATUS = 25     # Y
COL_FILE_NAME = 26          # Z
COL_FILE_SIZE_BYTES = 27    # AA
COL_COMPRESS_STATUS = 28    # AB
COL_COMPRESSED_FILE_ID = 29 # AC
COL_COMPRESSED_LINK = 30    # AD
COL_MAIN_FILE_STATUS = 31   # AE
COL_FOLDER_EXISTS = 32      # AF


def col_to_a1(col_idx: int) -> str:
    out = ""
    while col_idx > 0:
        col_idx, rem = divmod(col_idx - 1, 26)
        out = chr(65 + rem) + out
    return out


def get_creds() -> Credentials:
    if not (CLIENT_ID and CLIENT_SECRET and REFRESH_TOKEN):
        raise RuntimeError("Missing GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, or GOOGLE_OAUTH_REFRESH_TOKEN.")
    return Credentials(
        token=None,
        refresh_token=REFRESH_TOKEN,
        token_uri="https://oauth2.googleapis.com/token",
        client_id=CLIENT_ID,
        client_secret=CLIENT_SECRET,
        scopes=SCOPES,
    )


def get_or_create_compressed_folder(drive_service, parent_id: str) -> str:
    safe_name = COMPRESSED_FOLDER_NAME.replace("'", "\\'")
    q = (
        f"'{parent_id}' in parents and name = '{safe_name}' "
        f"and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
    )
    res = drive_service.files().list(q=q, fields="files(id,name)", pageSize=10).execute()
    files = res.get("files", [])
    if files:
        return files[0]["id"]
    created = drive_service.files().create(
        body={"name": COMPRESSED_FOLDER_NAME, "mimeType": "application/vnd.google-apps.folder", "parents": [parent_id]},
        fields="id",
    ).execute()
    return created["id"]


def update_sheet_cells(sheets_service, row_idx: int, updates: dict) -> None:
    data = [
        {"range": f"{SHEET_TAB_NAME}!{col_to_a1(col_idx)}{row_idx}", "values": [[val]]}
        for col_idx, val in updates.items()
    ]
    sheets_service.spreadsheets().values().batchUpdate(
        spreadsheetId=SPREADSHEET_ID,
        body={"valueInputOption": "USER_ENTERED", "data": data},
    ).execute()


def sanitize_filename(name: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*]+', "_", name).strip() or "video.mp4"
    return Path(cleaned).stem + ".mp4"


def download_file(drive_service, file_id: str, dest: Path) -> None:
    req = drive_service.files().get_media(fileId=file_id)
    with open(dest, "wb") as fh:
        downloader = MediaIoBaseDownload(fh, req, chunksize=5 * 1024 * 1024)
        done = False
        while not done:
            _, done = downloader.next_chunk()


def compress_video(src: Path, dst: Path) -> None:
    cmd = [
        "ffmpeg",
        "-y",
        "-i", str(src),
        "-c:v", "libx264",
        "-crf", "21",
        "-preset", "medium",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "192k",
        "-movflags", "+faststart",
        str(dst),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg failed: {proc.stderr[-600:]}")
    if not dst.exists() or dst.stat().st_size <= 0:
        raise RuntimeError("Compressed file is empty.")


def main() -> None:
    if not SPREADSHEET_ID:
        print("VIDEO_SHEET_ID secret is required.")
        sys.exit(1)

    creds = get_creds()
    drive_service = build("drive", "v3", credentials=creds)
    sheets_service = build("sheets", "v4", credentials=creds)
    compressed_folder_id = get_or_create_compressed_folder(drive_service, ROOT_FOLDER_ID)

    resp = sheets_service.spreadsheets().values().get(
        spreadsheetId=SPREADSHEET_ID,
        range=f"{SHEET_TAB_NAME}!A2:AF",
    ).execute()
    rows = resp.get("values", [])

    processed_count = 0
    with tempfile.TemporaryDirectory() as tmp_root:
        tmp_dir = Path(tmp_root)
        for i, r in enumerate(rows):
            if processed_count >= MAX_VIDEOS_PER_RUN:
                break
            row_idx = i + 2

            def cell(col_1based: int) -> str:
                idx = col_1based - 1
                return str(r[idx]).strip() if idx < len(r) and r[idx] is not None else ""

            orig_id = cell(COL_DRIVE_FILE_ID)
            overall = cell(COL_OVERALL_STATUS).lower()
            comp_status = cell(COL_COMPRESS_STATUS).lower()
            comp_id = cell(COL_COMPRESSED_FILE_ID)

            if not orig_id or overall in ("deleted", "trashed"):
                continue
            if comp_status == "compressed" and comp_id:
                continue

            print(f"[Row {row_idx}] Compressing Drive file {orig_id} ...")
            update_sheet_cells(sheets_service, row_idx, {COL_COMPRESS_STATUS: "Compressing"})

            try:
                meta = drive_service.files().get(fileId=orig_id, fields="id,name,size,trashed").execute()
                if meta.get("trashed"):
                    raise RuntimeError("Original file is in Trash.")
                orig_name = meta.get("name") or f"{orig_id}.mp4"
                orig_size = int(meta.get("size") or 0)
                if orig_size <= 0:
                    raise RuntimeError("Original file size is 0.")

                out_name = sanitize_filename(orig_name)
                src_path = tmp_dir / f"row{row_idx}_src_{orig_name}"
                dst_path = tmp_dir / f"row{row_idx}_cmp_{out_name}"

                download_file(drive_service, orig_id, src_path)
                compress_video(src_path, dst_path)

                media = MediaFileUpload(str(dst_path), mimetype="video/mp4", resumable=True)
                uploaded = drive_service.files().create(
                    body={"name": out_name, "parents": [compressed_folder_id]},
                    media_body=media,
                    fields="id,size,webViewLink",
                ).execute()
                new_id = uploaded["id"]
                new_link = uploaded.get("webViewLink") or f"https://drive.google.com/file/d/{new_id}/view"

                verify_meta = drive_service.files().get(fileId=new_id, fields="id,size").execute()
                if not verify_meta.get("id") or int(verify_meta.get("size") or 0) <= 0:
                    raise RuntimeError("Uploaded compressed file verification failed.")

                updates = {
                    COL_FILE_NAME: orig_name,
                    COL_FILE_SIZE_BYTES: orig_size,
                    COL_COMPRESS_STATUS: "Compressed",
                    COL_COMPRESSED_FILE_ID: new_id,
                    COL_COMPRESSED_LINK: new_link,
                    COL_FOLDER_EXISTS: "Yes",
                }
                if not cell(COL_DRIVE_LINK):
                    updates[COL_DRIVE_LINK] = f"https://drive.google.com/file/d/{orig_id}/view"
                update_sheet_cells(sheets_service, row_idx, updates)

                if DELETE_ORIGINAL_PERMANENTLY:
                    drive_service.files().delete(fileId=orig_id).execute()
                    main_status = "PermanentlyDeleted"
                else:
                    drive_service.files().update(fileId=orig_id, body={"trashed": True}).execute()
                    main_status = "Trashed"

                update_sheet_cells(sheets_service, row_idx, {COL_MAIN_FILE_STATUS: main_status})
                processed_count += 1
                print(f"[Row {row_idx}] Done -> {new_id} ({main_status})")

                try:
                    src_path.unlink(missing_ok=True)
                    dst_path.unlink(missing_ok=True)
                except Exception:
                    pass
            except Exception as exc:
                print(f"[Row {row_idx}] ERROR: {exc}")
                update_sheet_cells(sheets_service, row_idx, {COL_COMPRESS_STATUS: "Failed"})


if __name__ == "__main__":
    main()
