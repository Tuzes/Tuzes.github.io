# Android AI Assist技术栈

# **A2UI**

## A2UI介绍：

当前AI常见的一个工作流程中：

在ai对人类发送的消息做出的回应中，能经常性的见到AI绘制了一个简单易懂的界面来介绍一些内容。还可以与之交互。比如：下边界面

![image\.png](../../assets/android-ai-assist/image.png)

那么界面是如何绘制的呢？ai的使用各个平台都有，网页版、windws、android、ios、macos、harmoneyos等非常众多的平台。显然当前常见的结构化文本并不太能满足更为丰富的界面的绘制（绘制一个网页or应用内内嵌的，可交互的界面）。故A2UI因此而生。



A2UI是一个协议。它规定了一些语法，去用来描述一个界面应当长什么样，可以进行怎样的交互。描述的语法选择了json。

官方文档请见：[Overview: How A2UI Works](https://a2ui.org/concepts/overview/)

而跨平台的实现则是由，各类平台自行实现自己的渲染器，只需要支持A2UI的json字符串即可。

具体渲染则交由渲染器自行决定。对于同一个json描述，不同的渲染器可以自行决定渲染的效果，这也导致了，不同渲染器可能有不同的渲染效果。

Android在AndroidX 库创建了自己的A2UI渲染器：Jetpack Compose

截至26\.12\.1当前最新版本实现是1\.0\.0\-alpha02，仅支持A2UI的v0\.9\.1版本语法

[Jetpack Compose 的智能体到界面渲染器 \(A2UI\)  \|  Android Developers](https://developer.android.google.cn/develop/ui/compose/agentic?hl=zh-cn)

## 示例：

此网站可以在线预览一个网站版本的实现：[A2UI Playground by CopilotKit](https://a2ui.open.bot/)

这里来点简单示例看看安卓版本渲染器效果，顺带看看结构（0\.9\.1版本）：

创建一个简单的id为flight\_search的surface

```JSON
{
  "version": "v0.9",
  "createSurface": {
    "surfaceId": "flight_search",
    "catalogId": "https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json",
    "sendDataModel": false
  }
}
```

然后再发送json更新组件（updateComponents）：

一个特征是：A2UI surface不是深度嵌套 JSON 对象，而是将组件实例存储在一个平面列表中，父组件引用子 ID，使布局方便 LLM 逐步流式传输。

即：通过children字段指定当前\{\}的子级是谁。而不是直接使用\{\{\}\}嵌套来完成子级结构

```JSON
{
  "version": "v0.9",
  "updateComponents": {
    "surfaceId": "flight_search",
    "components": [
      {
        "id": "root",
        "component": "Column",
        "children": ["header", "btn_select_lh458"]
      },
      {
        "id": "header",
        "component": "Text",
        "text": "Outbound Flights"
      },
      {
        "id": "btn_select_label",
        "component": "Text",
        "text": "Select LH458 ($680)"
      },
      {
        "id": "btn_select_lh458",
        "component": "Button",
        "child": "btn_select_label",
        "variant": "primary",
        "action": {
          "event": {
            "name": "select_flight",
            "context": {
              "flightId": "LH458",
              "price": {"path": "/flights/0/price"}
            }
          }
        }
      }
    ]
  }
}
```

根据这个json，就可以渲染出一个surface：

![image\.png](../../assets/android-ai-assist/image-1.png)



界面和surface对应关系如下

最上方是header：OutboundFlights

下方是button包裹一个label

![image\.png](../../assets/android-ai-assist/image-8.png)



界面元素都是由一个又一个组件（component）组成的

那么AI如何知道都支持什么组件？



## 支持清单 Catalog：

在createsurface时有声明一个catalogID

每一个catlogID对应一个catalog。catalog内声明了可用组件内容。

catalog = Agent 和渲染器共用的一份合约（组件 schema \+ 函数 \+ 给 LLM 的指令），核心作用是让 Agent 只发数据、渲染器只画白名单里的原生组件；**catalogId 写成 URL 只是为了借域名的全球唯一性当命名空间**、并充当双方协商时的匹配键，它本质是个不透明字符串 ID，注册时贴上去、协商时对上号即可，**不代表渲染时要联网去下载那个 JSON。A2UI协议未提供在运行时动态声明catalog的通信通道。**（虽然我理解可以自行实现）



注意点:**catalog内容必须在agent侧以及渲染测保持相同内容**，以达成：agent输出的符合catalog的json一定能被正常渲染。

比如上述示例传入的catalog内容为 https://a2ui\.org/specification/v0\_9/catalogs/basic/catalog\.json



既然catalog是只约束了在agent侧以及渲染测保持相同内容，那么就可以做自定义组件

### 自定义组件

先定义实现一个组件。组件名为*FlightStatusCard*

![image\.png](../../assets/android-ai-assist/image-11.png)

再在catalog声明中添加上这个组件

![image\.png](../../assets/android-ai-assist/image-9.png)

然后就能用了：

```JSON
##先创建一个surface
{
  "version": "v0.9",
  "createSurface": {
    "surfaceId": "flight_search",
    "catalogId": "https://example.com/catalogs/travel/v1/catalog.json"
  }
}

##然后更新，添加上刚刚自定义的components：FlightStatusCard，再传入对应参数即可
{
  "version": "v0.9",
  "updateComponents": {
    "surfaceId": "flight_search",
    "components": [
      {
        "id": "root",
        "component": "Column",
        "children": [
          "flight_card"
        ]
      },
      {
        "id": "flight_card",
        "component": "FlightStatusCard",
        "flightNumber": "NH 105",
        "fareAmount": 680,
        "actions": [
          "btn_select_label"
        ]
      },
      {
        "id": "btn_select_label",
        "component": "Text",
        "text": "Select NH 105"
      }
    ]
  }
}
```

渲染效果如下：

![image\.png](../../assets/android-ai-assist/image-6.png)

## 数据绑定

上述内容是界面的约定。

对于数据是如何处理的？比如对于这么一个界面，输入的邮箱是保存在哪里的？点击确认按钮时，代码从哪里读取数据发送给Agent？

![image\.png](../../assets/android-ai-assist/image-3.png)

在前端有个概念叫数据绑定。即界面显示的数据A与代码中的变量B进行绑定。双向数据绑定即任意一方变动都会给另外一方数据同步进行修改。单向数据绑定则是A变动B同步变动，但B变动A不变（或者反过来）



但是一般前端而言，界面与数据变量则是在开发时就定死的。而A2UI场景不同，A2UI是由Agent发送的数据动态创建的一个动态界面。



那么对于这种动态生成的界面，A2UI的数据是如何绑定和存储的？

A2UI 通过赋予每个表面一个隔离的 JSON 数据模型（DataModel）并将组件绑定到该模型中的路径，将 UI 组件结构与运行时数据分离。



在 A2UI 的逻辑模型中，每个 Surface 都拥有一个与之关联的独立 DataModel，初始状态为空。

发送 `createSurface` 后会自动创建一个DataModel。

**DataModel 不需要提前定义数据结构，也不需要界面存在。**

即：

![image\.png](../../assets/android-ai-assist/image-7.png)

**可以将 Surface 理解为一个同时持有 UI 组件树和 JSON 状态树的容器。** `createSurface` 负责建立这个容器，`updateComponents` 负责维护组件树，`updateDataModel` 负责维护状态树，而 Data Binding 则负责建立这两棵树之间的关联。



### 如何绑定

**绑定关系需要你显式声明，**并不是使用了 `TextField` 这样的双向绑定组件，它就会自动寻找 DataModel 中的某个字段进行绑定。

在组件创建（`updateComponents` ）的声明内进行数据绑定。

比如：

```JSON
{
  "id": "nameText",
  "component": "Text",
  "text": {
    "path": "/user/name"
  }
}
```

那么此时 `Text.text` 就和 `/user/name` 建立了单向绑定关系。

/user/name在DataModel中以这种形式存在：

```JSON
{
  "user": {
    "name": "Alice"
  }
}
```

但是**具体的单向、双向行为由组件的 Renderer 实现**，及渲染引擎已经定义了上述的text component是单项数据绑定，那么你就不能发送json来改为双向数据绑定，在这个组件的定义之初，就已经定义好了是双向绑定还是单项绑定。

![image\.png](../../assets/android-ai-assist/image-15.png)

可以发现，两者的绑定语法完全一样。



### 数据绑定示例：

先建立个界面

```JSON
创建surfaceId为booking的空界面
{
  "version": "v0.9",
  "createSurface": {
    "surfaceId": "booking",
    "catalogId": "https://example.com/catalogs/travel/v1/catalog.json"
  }
}

添加上组件
将定义名字为destinationText的text组件和/reservation/destination数据绑定上去。
{
  "version": "v0.9",
  "updateComponents": {
    "surfaceId": "booking",
    "components": [
      {
        "id": "root",
        "component": "Column",
        "children": [
          "title",
          "destinationLabel",
          "destinationText"
        ]
      },
      {
        "id": "title",
        "component": "Text",
        "text": "旅行预订"
      },
      {
        "id": "destinationLabel",
        "component": "Text",
        "text": "目的地"
      },
      {
        "id": "destinationText",
        "component": "Text",
        "text": {
          "path": "/reservation/destination"
        }
      }
    ]
  }
}

更新数据
{
  "version": "v0.9",
  "updateDataModel": {
    "surfaceId": "booking",
    "path": "/reservation/destination",
    "value": "Kyoto, Japan"
  }
}

```

效果如下：

![image\.png](../../assets/android-ai-assist/image-12.png)



## 与Agent的事件传递：

A2UI是与agent交互的界面。

界面的变化、用户的输入应当传递至Agent。

A2UI还定义了界面与Agent的通信方式。



同样的，在更新组件时定义，定义event消息。举例一个预定按钮，事件名为confirmReservation，content内容和/reservation/destination进行数据绑定。

```JSON
{
  "id": "confirmButton",
  "component": "Button",
  "child": "confirmLabel",
  "action": {
    "event": {
      "name": "confirmReservation",
      "context": {
        "destination": {
          "path": "/reservation/destination"
        }
      }
    }
  }
}
```

界面效果：

![image\.png](../../assets/android-ai-assist/image-5.png)

### event消息拼接规则

event传递消息，根据定义时的字段，可以根据字段值不同自动拼接。拼接规则则是协议规定好的

![image\.png](../../assets/android-ai-assist/image-10.png)



## Function

对于某些场景，用户的一些操作可以触发函数。（比如点击按钮后，打开一个网站，做某些数据校验等）

但是函数相对没那么自由。每个可用的 Function 都需要在 Catalog 中声明名称和参数。Function 实现更是需要预先做好实现（毕竟函数需要编译器编译的\.\.\.），Agent 发送的 JSON 只能声明调用哪个 Function，以及传入什么参数，不能临时生成一个新的 Function 实现。

![image\.png](../../assets/android-ai-assist/image-2.png)



### Function的触发

Function 不仅可以绑定在 Button 的 `action` 上，也可以用于组件属性、数据转换和输入校验等场景。

button的不在赘述。举个输入框、滑动条自动触发的例子

```JSON
**....省略createSurface内容，以及部分updateComponents的JSON，下文是updateComponents中的一个组件：**
 **{
        "id": "totalPrice",
        "component": "Text",
        "text": {
          "call": "calculateTotal",
          "args": {
            "price": {
              "path": "/order/price"
            },
            "quantity": {
              "path": "/order/quantity"
            }
          },
          "returnType": "string"
****        }**
```

界面效果：每当进度条拖动时，自动触发价格变化。

![image\.png](../../assets/android-ai-assist/image-14.png)

上述变动触发源，没有任何 action、event 或 onValueChanged 的声明。

关键在于 `totalPrice` 这个 Text 组件的 `text` 属性，不是绑定某个具体的数据，而是绑定了一个函数表达式。

仅仅是当 DataModel 发生变化时，Compose 的响应式状态机制触发重组，并重新计算函数结果。

**一个很重要的细节**

在这个例子中，函数执行完毕后，DataModel 仍然是：

```JSON
{
  "order": {
    "price": 70,
    "quantity": 3
  }
}
```

并不会突然出现："total": 300这个字段，因为 Function 的返回值在这里直接用于 `Text.text` 属性，并没有声明将结果写回 DataModel。



**注意：**

**在 v0\.9\.1 中，Function 只能在 Renderer 端执行**。即只能由客户端提供的组件来执行function（目前安卓的实现仅支持0\.9\.1）

但是在 v1\.0 中，新引入了 Agent 端的远程 Function。Renderer 会根据本地是否存在对应的函数实现，决定本地执行还是请求 Agent（有待安卓实现1\.0版本）

![image\.png](../../assets/android-ai-assist/image-13.png)



# AppFunctions

[AppFunctions 概览  \|  AI  \|  Android Developers](https://developer.android.google.cn/ai/appfunctions?hl=zh-cn)

## 为什么要有AppFunctions

端侧agent的工作总是少不了与各种应用交互。

比如：

![image\.png](../../assets/android-ai-assist/image-4.png)

Agent如何对应用进行操控，那就少不了MCP等功能。

Android作为一个系统，面临各式应用众多，自然不可能由各个应用自行出行自己的MCP

故而有了AppFunction

每个应用可以自行声明本App提供什么能力，统一注册进入AppFunctionManager

Agent就可以从AppFunctionManager中读取当前系统内支持什么功能，进而完成用户的命令。
