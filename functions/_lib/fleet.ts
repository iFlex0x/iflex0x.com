// One entry per Commons photograph. Order determines the daily rotation.
export type Aircraft = { reg: string; model: string; file: string };

export const FLEET: readonly Aircraft[] = [
    { reg: "82-8000", model: "Boeing VC-25A", file: "File:82-8000@PEK (20171108141951).jpg" },
    { reg: "92-9000", model: "Boeing VC-25A", file: "File:92-9000@PEK (20141110091435).JPG" },
    {
        reg: "UR-82060",
        model: "Antonov An-225 Mriya",
        file: "File:UR-82060@TSN (20200426124033).jpg",
    },
    { reg: "G-BOAC", model: "Concorde", file: "File:British Airways Concorde G-BOAC 02.jpg" },
    {
        reg: "F-GSTA",
        model: "Airbus A300-600ST Beluga",
        file: "File:Airbus Beluga 1 F-GSTA 02.jpg",
    },
    { reg: "F-WWEA", model: "Airbus A380-800", file: "File:A380 F-WWEA LEGT 2.jpg" },
    {
        reg: "F-WXLR",
        model: "Airbus A321XLR",
        file: "File:F-WXLR, ILA 2024, Schoenefeld (ILA45296).jpg",
    },
    {
        reg: "N905NA",
        model: "Boeing 747 Shuttle Carrier",
        file: "File:Shuttle Carrier Aircraft N905NA at Space Center Houston.jpg",
    },
    {
        reg: "N780BA",
        model: "Boeing 747 Dreamlifter",
        file: "File:07142018 Boeing Company B744LCF N780BA KPAE NASEDIT2 (43830183822).jpg",
    },
    {
        reg: "N787BA",
        model: "Boeing 787-8 Dreamliner",
        file: "File:N787BA Boeing 787 Boeing Co (7286114022).jpg",
    },
    {
        reg: "JA873A",
        model: "Boeing 787-9 Dreamliner",
        file: "File:JA873A@PEK (20200705130524).jpg",
    },
    {
        reg: "JA789A",
        model: "Boeing 777-300ER",
        file: "File:ANA Boeing 777-300ER; JA789A@HKG;04.08.2011 615ge (6207793648).jpg",
    },
    {
        reg: "G-EUPJ",
        model: "Airbus A319-100",
        file: "File:20251011 British Airways G-EUPJ EGLL.jpg",
    },
    { reg: "9V-SKA", model: "Airbus A380-800", file: "File:9V-SKA@PEK (20170309171352).jpg" },
    {
        reg: "VH-OQA",
        model: "Airbus A380-800",
        file: "File:Qantas a380 vh-oqa takeoff heathrow arp.jpg",
    },
    { reg: "D-ABYT", model: "Boeing 747-8", file: "File:D-ABYT@HKG (20190222160855).jpg" },
    {
        reg: "PH-BVA",
        model: "Boeing 777-300ER",
        file: "File:KLM B777-306ER (PH-BVA) at Amsterdam Airport Schiphol (1).jpg",
    },
    { reg: "N722BD", model: "Learjet 60", file: "File:N722BD Sint Maarten (3).jpg" }, // RIP to all 9 crew and passengers of the crash.
    { reg: "A7-ANB", model: "Airbus A350-1000", file: "File:A7-ANB 09072018LHR (29510026258).jpg" },
    {
        reg: "TF-AAK",
        model: "Boeing 747-400",
        file: 'File:Air Atlanta Icelandic Boeing 747-428 TF-AAK "Ed Force One" (26808846474).jpg',
    },
];
