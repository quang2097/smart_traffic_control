// Match the Traffic palette in the submodule's PngMap.cpp. Red is an encoded
// road mask, not a red traffic signal; display terrain in neutral colors.
export function displayMapPixels(data:Uint8ClampedArray){
  const wall=[21,46,40],road=[221,229,219],divider=[91,73,91],spawn=[179,211,171],destination=[175,197,218],marker=[150,166,166];
  for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2],a=data[i+3];let color=wall;
    if(a>=128){if(r>=128&&b>=128&&b>g+8&&r>g+20)color=divider;
      else if(r>=128&&g>=128&&b<Math.min(r,g)*.65)color=spawn;
      else if(g>=100&&g>r*1.4&&g>b*1.4)color=destination;
      else if(b>=100&&b>r*1.4&&b>g*1.4)color=marker;
      else if(r>=100&&r>g*1.4&&r>b*1.4)color=road;}
    data[i]=color[0];data[i+1]=color[1];data[i+2]=color[2];data[i+3]=255;
  }return data;
}
