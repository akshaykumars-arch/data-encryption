
import os
import uuid
from io import BytesIO

from flask import Flask, jsonify, request, send_file
from flask_cors import CORS
from dotenv import load_dotenv
from supabase import create_client

load_dotenv()

app = Flask(__name__)
CORS(app)

app.config["MAX_CONTENT_LENGTH"] = 45 * 1024 * 1024

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

BUCKET_NAME = "encrypted-files"

if not SUPABASE_URL or not SUPABASE_KEY:
    raise RuntimeError("Supabase environment variables are missing.")

supabase = create_client(SUPABASE_URL, SUPABASE_KEY)


@app.route("/")
def home():
    return jsonify({
        "project": "Secure Cloud Data Encryption",
        "status": "Backend is running",
        "storage": "Supabase"
    })


@app.route("/health")
def health():
    return jsonify({"status": "healthy"})


# Upload an already-encrypted file
@app.route("/api/files", methods=["POST"])
def upload_file():
    try:
        file = request.files.get("file")

        if not file or not file.filename:
            return jsonify({"error": "No file provided"}), 400

        filename = os.path.basename(file.filename)

        if not filename:
            return jsonify({"error": "Invalid filename"}), 400

        encrypted_data = file.read()

        if not encrypted_data:
            return jsonify({"error": "Empty file"}), 400

        file_id = str(uuid.uuid4())
        storage_path = f"{file_id}.svault"

        # Store encrypted file in Supabase Storage
        supabase.storage.from_(BUCKET_NAME).upload(
            path=storage_path,
            file=encrypted_data,
            file_options={
                "content-type": "application/octet-stream",
                "upsert": "false"
            }
        )

        try:
            # Store metadata in Supabase Database
            result = supabase.table("files").insert({
                "id": file_id,
                "filename": filename,
                "storage_path": storage_path,
                "file_size": len(encrypted_data)
            }).execute()

        except Exception:
            # Roll back uploaded object if metadata insert fails
            supabase.storage.from_(BUCKET_NAME).remove(
                [storage_path]
            )
            raise

        return jsonify({
            "message": "Encrypted file stored successfully",
            "file": result.data[0]
        }), 201

    except Exception:
        app.logger.exception("File upload failed")
        return jsonify({
            "error": "File upload failed. Check server configuration."
        }), 500


# List saved file details
@app.route("/api/files", methods=["GET"])
def list_files():
    try:
        result = (
            supabase.table("files")
            .select("id, filename, file_size, created_at")
            .order("created_at", desc=True)
            .execute()
        )

        return jsonify({
            "files": result.data
        })

    except Exception:
        app.logger.exception("File listing failed")
        return jsonify({"error": "Unable to retrieve files"}), 500


# Download encrypted file
@app.route("/api/files/<file_id>", methods=["GET"])
def download_file(file_id):
    try:
        result = (
            supabase.table("files")
            .select("filename, storage_path")
            .eq("id", file_id)
            .limit(1)
            .execute()
        )

        if not result.data:
            return jsonify({"error": "File not found"}), 404

        record = result.data[0]

        encrypted_data = (
            supabase.storage
            .from_(BUCKET_NAME)
            .download(record["storage_path"])
        )

        return send_file(
            BytesIO(encrypted_data),
            as_attachment=True,
            download_name=record["filename"],
            mimetype="application/octet-stream"
        )

    except Exception:
        app.logger.exception("File download failed")
        return jsonify({"error": "Unable to download file"}), 500


# Delete encrypted file and its metadata
@app.route("/api/files/<file_id>", methods=["DELETE"])
def delete_file(file_id):
    try:
        result = (
            supabase.table("files")
            .select("storage_path")
            .eq("id", file_id)
            .limit(1)
            .execute()
        )

        if not result.data:
            return jsonify({"error": "File not found"}), 404

        storage_path = result.data[0]["storage_path"]

        supabase.storage.from_(BUCKET_NAME).remove(
            [storage_path]
        )

        supabase.table("files").delete().eq(
            "id", file_id
        ).execute()

        return jsonify({
            "message": "Encrypted file deleted successfully"
        })

    except Exception:
        app.logger.exception("File deletion failed")
        return jsonify({"error": "Unable to delete file"}), 500


if __name__ == "__main__":
    app.run(
        host="0.0.0.0",
        port=5000,
        debug=False
    )
