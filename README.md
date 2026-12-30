# FF14 替代裝查詢

貼上 [Asvel 配裝器](https://asvel.github.io/ffxiv-gearing/) 的分享連結，把零式、絕境、肝武等難刷的部位換成好取得的裝備，並顯示傷害期望與 GCD 的變化。

沒有現成的推薦配裝時，也可以貼自動配裝網站 bis.xivtc.com 的網址（依設定模擬）或整頁複製的文字，從那套開始換。

## 功能

- 依取得方式決定哪些裝備算難刷，也可以逐件勾選
- 看單一部位的替代品，或一次替換所有勾選的部位並重新安排魔晶石
- 自動選最划算的食物，也可以比較後自己換
- 依副本的等級與裝等同步計算，高等裝備同步後也會列入比較
- 說明等級與裝等同步的規則，並標出每件裝備套用哪一條
- 和其他配裝在同一個副本條件下比較：貼上分享連結、自動配裝網站 bis.xivtc.com 的頁面文字，或它的網址（依設定模擬）
- 可限制 GCD、禁斷鑲嵌、裝等下限、角色等級、繁中服已有的裝備
- 結果可以複製連結分享，或直接在 Asvel 配裝器開啟

## 已知限制

- 傷害是每威力的期望值，不含技能循環。GCD 改變時，實際差距可能和顯示的不同。
- 一次替換多件用的是近似搜尋，不保證是數學上的最佳解。
- 取得方式的資料以陸服整理的內容為主，各伺服器版本可能不同。
- 可自訂屬性的肝武不會出現在替代品裡。
- 同步規則整理自玩家資料，不是官方說明。
- 依網址模擬的自動配裝由本站計算，不含可自訂屬性的肝武，和原網站的結果可能略有不同。

## 開發

純靜態網站，沒有建置步驟。在這個資料夾開任何靜態伺服器即可，例如：

```
python -m http.server 5178
```

遊戲改版後更新裝備資料：

```
npm install
npm run data -- --refresh
```

## 資料與授權

程式碼採 MIT 授權，見 [LICENSE](LICENSE)。

- 計算公式、裝備資料、取得方式、分享格式：[Asvel/ffxiv-gearing](https://github.com/Asvel/ffxiv-gearing)（MIT）
- 繁體中文名稱：[thewakingsands/ffxiv-datamining-tc](https://github.com/thewakingsands/ffxiv-datamining-tc)
- 裝備限制（只能持有一件、可否交易）：[skyborn-industries/xiv-data](https://github.com/skyborn-industries/xiv-data)

遊戲資料與名稱的權利屬於 SQUARE ENIX，不在 MIT 授權範圍內。

FINAL FANTASY XIV © SQUARE ENIX CO., LTD. 本專案為玩家自製，與官方無關。
