import { androidClient, saveAndroidDemoFile } from './connection';

export async function exportFile(blob: Blob, name: string): Promise<string> {
  if (androidClient || window.desktopTraffic?.saveFile) {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(new Error('Không đọc được dữ liệu xuất.'));
      reader.readAsDataURL(blob);
    });
    if (androidClient) {
      const result = await saveAndroidDemoFile(name, data);
      return result.saved ? `Đã lưu ${result.name || name} tại vị trí bạn chọn.` : 'Đã hủy lưu tệp.';
    }
    const result = await window.desktopTraffic!.saveFile!(name, data);
    return result.saved ? `Đã lưu: ${result.path}` : 'Đã hủy lưu tệp.';
  }
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return `Đã yêu cầu tải ${name}. Kiểm tra mục Tệp tải xuống của trình duyệt.`;
}
