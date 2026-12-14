export function downloadFile(blob, filename) {
    if (!(blob instanceof Blob) || blob.size === 0) {
        throw new Error("The downloaded file is empty or invalid.");
    }

    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);

    try {
        link.click();
    } finally {
        link.remove();

        setTimeout(() => {
            URL.revokeObjectURL(url);
        }, 1000);
    }
}
